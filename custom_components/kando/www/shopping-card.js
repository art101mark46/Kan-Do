const CREATE = 1;
const UPDATE = 4;
const DESCRIPTION = 64;
const CHECKED = 'completed';
const ICON_URL = new URL('./icon.png', import.meta.url).href;

const template = document.createElement('template');
template.innerHTML = `
  <style>
    :host { display: block; color: var(--primary-text-color); }
    ha-card { padding: 16px; }
    header { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
    header img { width: 28px; height: 28px; object-fit: contain; }
    h2 { margin: 0; font-size: 1.2rem; }
    label { display: grid; gap: 4px; min-width: 0; font-size: .875rem; }
    input, select, button { font: inherit; box-sizing: border-box; }
    input:not([type=checkbox]), select {
      width: 100%; min-width: 0; min-height: 44px; padding: 6px 9px;
      color: inherit; background: var(--card-background-color, var(--primary-background-color));
      border: 1px solid var(--divider-color); border-radius: 8px;
    }
    form { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; margin-top: 12px; }
    [hidden] { display: none !important; }
    .name-input { flex: 1 1 120px; }
    .quantity-input { flex: 0 0 74px; }
    button { min-height: 44px; min-width: 44px; color: inherit; cursor: pointer;
      background: transparent; border: 1px solid var(--divider-color); border-radius: 8px; }
    button:disabled { opacity: .5; cursor: default; }
    .rename-form { flex: 1; margin: 6px 0; }
    .rename-form input { flex: 1 1 120px; width: auto; }
    .rename-form button, .rename { padding: 0 8px; }
    .add { padding: 0 14px; border: 0; color: var(--text-primary-color, white);
      background: var(--primary-color, #1976d2); font-weight: 600; }
    ul { list-style: none; margin: 6px 0; padding: 0; }
    li { display: flex; gap: 8px; align-items: center; min-height: 52px;
      border-bottom: 1px solid var(--divider-color); }
    .item-label { display: flex; flex: 1; align-items: center; gap: 8px; min-height: 44px;
      font-size: 1rem; overflow-wrap: anywhere; }
    .item-label input { width: 20px; height: 20px; margin: 0; accent-color: var(--primary-color); flex: none; }
    .stepper { flex: none; display: flex; align-items: center; gap: 4px; }
    .stepper output { text-align: center; min-width: 2ch; max-width: 9ch; overflow-wrap: anywhere; }
    summary { min-height: 44px; line-height: 44px; cursor: pointer; font-weight: 600; }
    details .item-label span { color: var(--secondary-text-color); text-decoration: line-through; }
    p { color: var(--secondary-text-color); margin: 10px 0; }
    .error { color: var(--error-color, #b00020); }
  </style>
  <ha-card>
    <header><img alt="" width="28" height="28"><h2></h2></header>
    <select aria-label="Shopping list"></select>
    <form hidden novalidate>
      <label class="name-input">Item <input name="item" type="text" maxlength="255" enterkeyhint="done" required></label>
      <label class="quantity-input">Quantity
        <input name="quantity" type="number" min="1" max="9007199254740991" step="1" value="1" inputmode="numeric">
      </label>
      <button class="add" type="button">Add</button>
    </form>
    <p class="error" role="alert" hidden></p>
    <p class="empty" role="status" hidden></p>
    <ul class="open"></ul>
    <details hidden><summary></summary><ul class="checked"></ul></details>
  </ha-card>`;

function addElement(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

class KanDoShoppingCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).append(template.content.cloneNode(true));
    this.header = this.shadowRoot.querySelector('header');
    this.logo = this.header.querySelector('img');
    this.logo.src = ICON_URL;
    this.titleElement = this.shadowRoot.querySelector('h2');
    this.select = this.shadowRoot.querySelector('select');
    this.form = this.shadowRoot.querySelector('form');
    this.addButton = this.form.querySelector('.add');
    this.quantityLabel = this.shadowRoot.querySelector('.quantity-input');
    this.empty = this.shadowRoot.querySelector('.empty');
    this.error = this.shadowRoot.querySelector('.error');
    this.openList = this.shadowRoot.querySelector('.open');
    this.checkedList = this.shadowRoot.querySelector('.checked');
    this.details = this.shadowRoot.querySelector('details');
    this.config = {};
    this.items = [];
    this.listKey = '';
    this.drafts = new Map();
    this.subscription = 0;

    this.select.addEventListener('change', () => this.selectList(this.select.value));
    this.render();
    this.form.addEventListener('input', (event) => this.saveDraft(event.target));
    this.form.addEventListener('change', (event) => this.saveDraft(event.target));
    this.addButton.addEventListener('click', () => this.addItem());
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.addItem();
    });
    this.form.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      if (event.target !== this.itemInput && event.target !== this.quantityInput) return;
      event.preventDefault();
      this.addItem();
    });
  }

  get itemInput() { return this.form.querySelector('input[name="item"]'); }

  get quantityInput() { return this.form.querySelector('input[name="quantity"]'); }

  saveDraft(input) {
    if (!this.selected || this.busy) return;
    const draft = this.drafts.get(this.selected) ?? { title: '', quantity: '1' };
    if (input === this.itemInput) draft.title = input.value;
    if (input === this.quantityInput) draft.quantity = input.value;
    this.drafts.set(this.selected, draft);
    this.setError('');
  }

  addItem() {
    if (this.busy || !this.available || !(this.features & CREATE)) return;
    const entityId = this.selected;
    const draft = this.drafts.get(entityId);
    const fields = new FormData(this.form);
    const title = (fields.get('item') || this.itemInput.value || draft?.title || '').trim();
    if (!title) {
      this.setError('Enter an item name.');
      this.itemInput.focus();
      return;
    }
    const data = { item: title };
    if (this.hasQuantity) {
      const quantity = this.quantityInput.value === '' ? 1 : this.quantityInput.valueAsNumber;
      if (this.quantityInput.validity.badInput || !Number.isSafeInteger(quantity) || quantity < 1) {
        this.setError('Enter a positive whole-number quantity.');
        this.quantityInput.focus();
        return;
      }
      data.description = String(quantity);
    }
    void this.mutate('add_item', data, () => {
      this.drafts.delete(entityId);
      this.itemInput.value = '';
      this.quantityInput.value = '1';
      this.itemInput.focus();
    });
  }

  static getStubConfig() { return {}; }

  static getConfigForm() {
    const labels = {
      title: 'Title',
      hide_title: 'Hide title',
      hide_logo: 'Hide logo',
      entity: 'Shopping list',
      single_list: 'Single-list mode',
    };
    return {
      schema: [
        { name: 'title', selector: { text: {} } },
        { name: 'hide_title', selector: { boolean: {} } },
        { name: 'hide_logo', selector: { boolean: {} } },
        { name: 'entity', selector: { entity: { filter: [{ domain: 'todo' }] } } },
        { name: 'single_list', selector: { boolean: {} } },
      ],
      computeLabel: ({ name }) => labels[name],
      computeHelper: ({ name }) => ({
        title: 'Leave blank to use Shopping.',
        entity: 'The list shown when the card first opens.',
        single_list: 'Show only the selected list and hide the list picker.',
      })[name],
    };
  }

  setConfig(config) {
    if (config.entity !== this.config.entity || config.single_list !== this.config.single_list) {
      this.selectDefaultList = true;
    }
    this.config = config;
    this.select.hidden = config.single_list === true;
    this.titleElement.textContent = String(config.title || '').trim() || 'Shopping';
    this.titleElement.hidden = config.hide_title === true;
    this.logo.hidden = config.hide_logo === true;
    this.header.hidden = this.titleElement.hidden && this.logo.hidden;
    this.updateLists();
    this.render();
  }

  getCardSize() { return 5; }

  set hass(hass) {
    const connectionChanged = this._hass?.connection !== hass.connection;
    this._hass = hass;
    if (connectionChanged) this.stopSubscription();
    this.updateLists();
  }

  connectedCallback() { this.updateLists(); }

  disconnectedCallback() { this.stopSubscription(); }

  get available() {
    return this.entity && !['unavailable', 'unknown'].includes(this.entity.state);
  }

  get features() { return this.entity?.attributes.supported_features ?? 0; }

  get hasQuantity() {
    return Boolean(this.entity?.attributes.kan_do_shopping_list && this.features & DESCRIPTION);
  }

  updateLists() {
    if (!this._hass || !this.isConnected) return;
    const lists = Object.values(this._hass.states)
      .filter(({ entity_id }) => entity_id.startsWith('todo.'))
      .sort((a, b) => this.name(a).localeCompare(this.name(b)));
    const listKey = JSON.stringify(lists.map((entity) => [entity.entity_id, this.name(entity)]));
    if (listKey !== this.listKey) {
      this.select.replaceChildren();
      for (const entity of lists) {
        const option = addElement(this.select, 'option', '', this.name(entity));
        option.value = entity.entity_id;
      }
      this.listKey = listKey;
    }
    const selected = this.selectDefaultList ? undefined : this.selected;
    this.selectDefaultList = false;
    const candidates = this.config.single_list === true
      ? [this.config.entity] : [selected, this.config.entity, lists[0]?.entity_id];
    const next = candidates.find((id) => lists.some((entity) => entity.entity_id === id));
    const previousEntity = this.entity;
    const wasAvailable = this.available;
    this.entity = lists.find((entity) => entity.entity_id === next);
    this.select.disabled = lists.length === 0 || Boolean(this.busy);
    if (next !== this.selected) {
      this.selectList(next);
    } else {
      this.select.value = next ?? '';
      if (!this.available && wasAvailable) this.stopSubscription();
      if (this.available && !this.subscribed && (!wasAvailable || this.needsSubscription)) this.subscribe();
      if (previousEntity !== this.entity) this.render();
    }
  }

  name(entity) { return entity.attributes.friendly_name || entity.entity_id; }

  selectList(entityId) {
    this.stopSubscription();
    this.selected = entityId;
    this.entity = entityId ? this._hass.states[entityId] : undefined;
    this.select.value = entityId ?? '';
    this.items = [];
    this.renameDraft = undefined;
    this.details.open = false;
    const draft = this.drafts.get(entityId);
    this.itemInput.value = draft?.title ?? '';
    this.quantityInput.value = draft?.quantity ?? '1';
    this.setError('');
    this.render();
    if (this.available) this.subscribe();
  }

  stopSubscription() {
    this.subscription += 1;
    if (this.unsubscribe) void this.unsubscribe().catch(() => {});
    this.unsubscribe = undefined;
    this.subscribed = false;
    this.needsSubscription = true;
  }

  async subscribe() {
    const revision = this.subscription;
    const entityId = this.selected;
    this.subscribed = true;
    this.needsSubscription = false;
    try {
      const unsubscribe = await this._hass.connection.subscribeMessage(({ items }) => {
        if (revision !== this.subscription) return;
        this.items = items;
        this.render();
      }, { type: 'todo/item/subscribe', entity_id: entityId });
      if (revision === this.subscription) this.unsubscribe = unsubscribe;
      else await unsubscribe();
    } catch {
      if (revision !== this.subscription) return;
      this.subscribed = false;
      this.setError('Could not load this list. Select another list or reload the dashboard.');
    }
  }

  setError(message) {
    this.error.textContent = message;
    this.error.hidden = !message;
  }

  async mutate(service, data, onSuccess) {
    if (this.busy || !this.available) return;
    const entityId = this.selected;
    const revision = this.subscription;
    this.busy = true;
    this.setError('');
    this.render();
    try {
      await this._hass.callService('todo', service, { entity_id: entityId, ...data });
      if (revision === this.subscription) onSuccess?.();
    } catch (error) {
      if (revision === this.subscription) this.setError(error.message || 'Could not save this change.');
    } finally {
      this.busy = false;
      this.render();
    }
  }

  render() {
    this.select.disabled = !this.entity || Boolean(this.busy);
    this.form.hidden = !this.available || !(this.features & CREATE);
    this.addButton.disabled = Boolean(this.busy);
    this.itemInput.readOnly = Boolean(this.busy);
    this.quantityInput.readOnly = Boolean(this.busy);
    this.quantityLabel.hidden = !this.hasQuantity;
    const open = this.items.filter((item) => item.status !== CHECKED);
    const checked = this.items.filter((item) => item.status === CHECKED);
    const focused = this.shadowRoot.activeElement?.dataset.shoppingFocus;
    this.renderItems(this.openList, this.available ? open : []);
    this.renderItems(this.checkedList, this.available ? checked : []);
    if (focused) {
      [...this.shadowRoot.querySelectorAll('[data-shopping-focus]')]
        .find((node) => node.dataset.shoppingFocus === focused)?.focus();
    }
    this.details.hidden = !this.available || !checked.length;
    this.details.querySelector('summary').textContent = `Checked off (${checked.length})`;
    this.empty.hidden = this.available && open.length > 0;
    const missing = this.config.single_list === true
      ? 'Choose an available shopping list in the card settings.' : 'No to-do lists found.';
    this.empty.textContent = !this.entity ? missing : !this.available
      ? 'This list is unavailable.' : checked.length ? 'Everything is checked off.' : 'Your list is empty.';
  }

  renderItems(list, items) {
    list.replaceChildren();
    for (const item of items) {
      const row = addElement(list, 'li');
      if (this.renameDraft?.uid === item.uid && (this.features & UPDATE)) {
        this.renderRenameForm(row, item);
        continue;
      }
      const label = addElement(row, 'label', 'item-label');
      const checkbox = addElement(label, 'input');
      checkbox.type = 'checkbox';
      checkbox.dataset.shoppingFocus = `${item.uid}:check`;
      checkbox.checked = item.status === CHECKED;
      checkbox.disabled = this.busy || !(this.features & UPDATE);
      checkbox.addEventListener('change', () => void this.mutate('update_item', {
        item: item.uid, status: checkbox.checked ? CHECKED : 'needs_action',
      }));
      addElement(label, 'span', '', item.summary);
      if (this.features & UPDATE) {
        const rename = addElement(row, 'button', 'rename', 'Edit');
        rename.type = 'button';
        rename.disabled = Boolean(this.busy);
        rename.dataset.shoppingFocus = `${item.uid}:edit`;
        rename.setAttribute('aria-label', `Rename ${item.summary}`);
        rename.addEventListener('click', () => {
          this.renameDraft = { uid: item.uid, title: item.summary };
          this.setError('');
          this.render();
          this.shadowRoot.querySelector('.rename-form input')?.select();
        });
      }

      if (this.hasQuantity) {
        const count = item.description == null ? 1 : Number(item.description);
        if (Number.isSafeInteger(count) && count > 0) {
          const controls = addElement(row, 'div', 'stepper');
          controls.setAttribute('role', 'group');
          controls.setAttribute('aria-label', `Quantity for ${item.summary}`);
          const adjust = (labelText, symbol, delta) => {
            const button = addElement(controls, 'button', '', symbol);
            button.type = 'button';
            button.dataset.shoppingFocus = `${item.uid}:${delta}`;
            button.setAttribute('aria-label', `${labelText} quantity for ${item.summary}`);
            const next = count + delta;
            button.disabled = this.busy || !(this.features & UPDATE) || next < 1 || !Number.isSafeInteger(next);
            button.addEventListener('click', () => void this.mutate('update_item', {
              item: item.uid, description: String(next),
            }));
          };
          adjust('Decrease', '−', -1);
          addElement(controls, 'output', '', String(count));
          adjust('Increase', '+', 1);
        } else if (item.description) {
          addElement(row, 'span', '', item.description);
        }
      }
    }
  }

  renderRenameForm(row, item) {
    const form = addElement(row, 'form', 'rename-form');
    form.noValidate = true;
    const input = addElement(form, 'input');
    input.type = 'text';
    input.setAttribute('aria-label', `New name for ${item.summary}`);
    input.dataset.shoppingFocus = `${item.uid}:rename`;
    input.value = this.renameDraft.title;
    input.readOnly = Boolean(this.busy);
    if (this.entity?.attributes.kan_do_shopping_list) input.maxLength = 255;
    input.addEventListener('input', () => {
      this.renameDraft.title = input.value;
      this.setError('');
    });
    const save = addElement(form, 'button', '', 'Save');
    save.type = 'submit';
    save.disabled = Boolean(this.busy);
    const cancel = addElement(form, 'button', '', 'Cancel');
    cancel.type = 'button';
    cancel.disabled = Boolean(this.busy);
    const close = () => {
      this.renameDraft = undefined;
      this.setError('');
      this.render();
      [...this.shadowRoot.querySelectorAll('.rename')]
        .find((button) => button.dataset.shoppingFocus === `${item.uid}:edit`)?.focus();
    };
    cancel.addEventListener('click', close);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.busy) close();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (this.busy) return;
      const title = input.value.trim();
      if (!title) {
        this.setError('Enter an item name.');
        input.focus();
      } else if (title === item.summary) {
        close();
      } else {
        void this.mutate('update_item', { item: item.uid, rename: title }, close);
      }
    });
  }
}

if (!customElements.get('kando-shopping-card')) {
  customElements.define('kando-shopping-card', KanDoShoppingCard);
  window.customCards ??= [];
  window.customCards.push({
    type: 'kando-shopping-card',
    name: 'Kan-Do Shopping',
    description: 'Shop from Kan-Do and Home Assistant to-do lists.',
  });
}
