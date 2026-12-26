
import { WeaponDialog } from "./weapon-dialog.js";
import { ActionCost } from "../action-cost.js";

export class ComboDialog extends Dialog {

  constructor(actor, title, diceOptions, append, options) {
    super(options);

    this.actor = actor;

    this.chatTitle = game.i18n.localize("DX3rd.Combo") + ": " + title; 
    this.skillId = diceOptions.skill;
    this.base = diceOptions.base;

    if (this.skillId != null)
      this.skill = actor.system.attributes.skills[this.skillId];
    else
      this.skill = "-";

    this.append = append;

    this.data = {
      title: game.i18n.localize("DX3rd.Combo"),
      content: "",
      buttons: {
        create: {
          label: "Apply",
          callback: () => this._onSubmit()

        }
      },
      default: 'create'
    };

  }

  /** @override */
  static get defaultOptions() {
    return mergeObject(super.defaultOptions, {
      template: "systems/dx3rd/templates/dialog/combo-dialog.html",
      classes: ["dx3rd", "dialog"],
      width: 600
    });
  }

  /** @override */
  activateListeners(html) {
    super.activateListeners(html);

    html.find('.item-label').click(this._onShowItemDetails.bind(this));
    html.find(".echo-item").click(this._echoItemDescription.bind(this));
  }

  /** @override */
  getData() {
    let actorSkills = duplicate(this.actor.system.attributes.skills);
    let effectList = [];

    for (let i of this.actor.items) {
      if (i.type == 'effect')
        effectList.push(i);
    }

    return {
      title: this.title,
      content: this.data.content,
      buttons: this.data.buttons,
      
      actor: this.actor,
      skill: this.skillId,
      base: this.base,
      effectList: effectList,
      actorSkills: actorSkills
    }
  }

  async _onSubmit() {
    const form = this.element;
    const effectList = form.find(".active-effect:checked").toArray().map(val => this.actor.items.get(val.dataset.id));
    const skill = form.find("#skill").val();
    const base = form.find("#base").val();
    const rollType = form.find("#roll").val();
    const attackRoll = form.find("#attackRoll").val();
    try { ActionCost.assertAvailable(effectList); }
    catch (error) { ui.notifications.warn(error.message); return; }
    let encroach = 0;
    const encroachStr = [];
    for (const effect of effectList) {
      const value = effect.system.encroach.value;
      if (Number.isNaN(Number(value))) encroachStr.push(value);
      else encroach += Number(value);
    }
    if (encroachStr.length) encroach += "+" + encroachStr.join("+");

    const runMacro = async (effect, target) => {
      const macro = game.macros.contents.find(m => m.name === effect.system.macro);
      if (macro) await macro.execute({ actor: this.actor, item: effect, target });
      else if (effect.system.macro) ui.notifications.warn("Do not find this macro: " + effect.system.macro);
    };
    let content = `<button class="chat-btn toggle-btn" data-style="effect-list">${game.i18n.localize("DX3rd.Effect")}</button>
      <div class="effect-list">`;

    for (let e of effectList) {
      content += `
        <div>
          <h4 class="item-name toggle-btn" data-style="item-description">`;
      content += `<img src="${e.img}" width="20" height="20" style="vertical-align : middle;margin-right:8px;">`;

      content += `<span class="item-label">[${e.system.level.value}] ${e.name}<br>
              <span style="color : gray; font-size : smaller;">
                ${game.i18n.localize("DX3rd.Timing")} : ${ Handlebars.compile('{{timing arg}}')({arg: e.system.timing}) } / 
                ${game.i18n.localize("DX3rd.Skill")} : ${ Handlebars.compile('{{skillByKey actor key}}')({actor: this.actor, key: e.system.skill}) } / 
                ${game.i18n.localize("DX3rd.Target")} : ${e.system.target} / 
                ${game.i18n.localize("DX3rd.Range")} : ${e.system.range} /
                ${game.i18n.localize("DX3rd.Encroach")} : ${e.system.encroach.value} /
                ${game.i18n.localize("DX3rd.Limit")} : ${e.system.limit}
                <span class="item-details-toggle"><i class="fas fa-chevron-down"></i></span>
              </span>
            </span>
          </h4>
          <div class="item-description">${e.system.description}</div>
        </div>
        `;
    }
    content += `</div>`;

    const start = async (targets, applyTargets = true) => {
      const action = ActionCost.create(this.actor, "encroachment", encroach, async () => {
        ActionCost.assertAvailable(effectList);
        for (const effect of effectList) {
          const updates = {};
          if (effect.system.active.disable !== "notCheck") updates["system.active.state"] = true;
          if (effect.system.used?.disable !== undefined && effect.system.used.disable !== "notCheck") {
            updates["system.used.state"] = Number(effect.system.used.state) + 1;
          }
          if (Object.keys(updates).length) await effect.update(updates);
          if (!effect.system.getTarget) await runMacro(effect);
        }
        for (const token of (applyTargets ? targets : [])) {
          for (const effect of effectList) {
            if (effect.system.effect.disable !== "notCheck") await effect.applyTarget(token.actor);
            if (effect.system.getTarget) await runMacro(effect, token.actor);
          }
        }
      });
      if (rollType === "-") return ActionCost.confirmWithoutRoll(action, this.chatTitle);
      const diceOptions = { action, rollType, base, skill, content, actionTargets: targets };
      if (attackRoll !== "-") {
        new WeaponDialog(this.actor, async weaponData => {
          diceOptions.attack = { value: weaponData.attack, type: attackRoll };
          await this.actor.rollDice(this.chatTitle, diceOptions, this.append);
        }).render(true);
      } else await this.actor.rollDice(this.chatTitle, diceOptions, this.append);
    };

    if (!effectList.some(effect => effect.system.getTarget)) return start(Array.from(game.user.targets || []), false);
    new Dialog({
      title: game.i18n.localize("DX3rd.SelectTarget"),
      content: "<p>Select targets</p>",
      buttons: {
        confirm: { label: "Confirm", callback: async () => {
          const targets = Array.from(game.user.targets || []);
          if (!targets.length) { ui.notifications.warn(game.i18n.localize("DX3rd.SelectTarget")); return; }
          await start(targets);
        }},
        cancel: { label: "Cancel" }
      },
      default: "cancel"
    }).render(true);
  }

  /* -------------------------------------------- */

  _onShowItemDetails(event) {
    const toggler = $(event.currentTarget);
    if ($(event.target).hasClass("active-effect") || $(event.target).hasClass("echo-item"))
      return;

    event.preventDefault();
    const item = toggler.parents('.item');
    const description = item.find('.item-description');

    toggler.toggleClass('open');
    description.slideToggle();
  }

  /* -------------------------------------------- */

  _echoItemDescription(event) {
    event.preventDefault();
    const li = event.currentTarget.closest(".item");
    let item = this.actor.items.get(li.dataset.itemId);

    item.toMessage();
  }

  /* -------------------------------------------- */



}