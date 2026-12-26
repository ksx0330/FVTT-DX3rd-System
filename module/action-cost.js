// All queues are local to this Foundry client. One action object per use.
export class ActionCost {
  static queues = new Map();
  static legacy = new Map();
  static nextId = 0;

  static actorKey(actor) { return actor.uuid ?? actor.id; }

  static async resolveCost(raw) {
    if (typeof raw !== "number" && typeof raw !== "string") throw new Error("Invalid action cost");
    const input = typeof raw === "string" ? raw.trim() : raw;
    const numeric = input === "" ? 0 : Number(input);
    let roll;
    let amount = numeric;
    if (Number.isNaN(numeric)) {
      roll = new Roll(input);
      await roll.roll({ async: true });
      amount = Number(roll.total);
    }
    if (!Number.isFinite(amount) || amount < 0) throw new Error("Invalid action cost");
    return { amount, roll };
  }

  static create(actor, type, raw, prepare = async () => {}) {
    let state = "pending";
    const action = {
      id: ++ActionCost.nextId,
      get state() { return state; },
      cancel() { if (state === "pending") state = "cancelled"; },
      async confirm(perform = async () => {}) {
        if (state !== "pending") return false;
        state = "queued";
        const key = ActionCost.actorKey(actor);
        const previous = ActionCost.queues.get(key) ?? Promise.resolve();
        const task = previous.catch(() => {}).then(async () => {
          state = "processing";
          try {
            if (!["hp", "encroachment"].includes(type)) throw new Error("Invalid cost type");
            const { amount, roll } = await ActionCost.resolveCost(raw);
            const current = () => Number(actor.system.attributes[type].value);
            const check = () => {
              const value = current();
              if (!Number.isFinite(value)) throw new Error("Invalid actor resource");
              if (type === "hp" && value < amount) throw new Error("Not enough HP");
              return value;
            };
            check();
            // No effect, usage counter or macro changes before confirmation.
            await prepare();
            // Roll uses the pre-cost encroachment bonus, as in the old flow.
            await perform();
            const before = check();
            const after = type === "hp" ? before - amount : before + amount;
            if (!Number.isFinite(after)) throw new Error("Invalid resulting resource");
            await actor.update({ [`system.attributes.${type}.value`]: after });
            state = "completed";
            const chatData = {
              speaker: ChatMessage.getSpeaker({ actor }),
              content: `<div class="context-box">${actor.name}(${type}): ${before} -> ${after} (${type === "hp" ? "-" : "+"}${amount})</div>`
            };
            if (roll) {
              chatData.content += await roll.render();
              chatData.type = CONST.CHAT_MESSAGE_TYPES.ROLL;
              chatData.sound = CONFIG.sounds.dice;
              chatData.roll = roll;
            }
            await ChatMessage.create(chatData, { rollMode: game.settings.get("core", "rollMode") });
            return true;
          } catch (error) {
            if (state !== "completed") state = "failed";
            console.error("DX3rd action cost", error);
            ui.notifications.error(error.message ?? String(error));
            return state === "completed";
          }
        });
        ActionCost.queues.set(key, task);
        try { return await task; }
        finally { if (ActionCost.queues.get(key) === task) ActionCost.queues.delete(key); }
      }
    };
    return action;
  }

  // Keep the old hooks available for external macros, scoped to the actor.
  static legacyKey(actor, key) { return JSON.stringify([this.actorKey(actor), key]); }
  static register(actor, key, type, cost) {
    const id = this.legacyKey(actor, key);
    if (this.legacy.has(id)) return false;
    this.legacy.set(id, { action: this.create(actor, type, cost), target: false, roll: false });
    return true;
  }
  static async notify(actor, key, usage) {
    const id = this.legacyKey(actor, key);
    const entry = this.legacy.get(id);
    if (!entry || !["target", "roll"].includes(usage)) return false;
    entry[usage] = true;
    if (!entry.target || !entry.roll || entry.action.state !== "pending") return false;
    try { return await entry.action.confirm(); }
    finally { if (this.legacy.get(id) === entry) this.legacy.delete(id); }
  }

  static confirmWithoutRoll(action, title) {
    new Dialog({
      title,
      content: "<p>Confirm action / 行動を確定しますか？</p>",
      buttons: {
        confirm: { label: "Confirm", callback: () => action.confirm() },
        cancel: { label: "Cancel", callback: () => action.cancel() }
      },
      default: "cancel",
      close: () => action.cancel()
    }).render(true);
  }

  static assertAvailable(items) {
    const counts = new Map();
    for (const item of items) {
      if (!item || !item.actor?.items.get(item.id)) throw new Error("Action item no longer exists");
      const used = item.system.used;
      if (!used || used.disable === "notCheck") continue;
      const count = (counts.get(item.id) ?? 0) + 1;
      counts.set(item.id, count);
      const max = Number(used.max) + (used.level ? Number(item.system.level?.value ?? 0) : 0);
      if (Number(used.state) + count > max) throw new Error("Do not use this item: " + item.name);
    }
  }
}
