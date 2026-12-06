"""A Home Assistant to-do entity for a Kan-Do shopping list."""

from homeassistant.components.todo import TodoItem, TodoItemStatus, TodoListEntity, TodoListEntityFeature
from homeassistant.const import CONF_TOKEN, CONF_URL
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .client import KanDoError, async_write_item

EDIT_FEATURES = (
    TodoListEntityFeature.CREATE_TODO_ITEM
    | TodoListEntityFeature.UPDATE_TODO_ITEM
    | TodoListEntityFeature.DELETE_TODO_ITEM
    | TodoListEntityFeature.SET_DESCRIPTION_ON_ITEM
)


async def async_setup_entry(hass, entry, async_add_entities):
    """Expose the configured shopping list as a to-do entity."""
    async_add_entities([KanDoTodoList(entry, async_get_clientsession(hass))])


def _quantity(description):
    value = (description or "").strip() or "1"
    if not value.isascii() or not value.isdecimal() or len(value) > 16:
        raise ServiceValidationError("Enter a positive whole-number quantity in Description.")
    quantity = int(value)
    if not 1 <= quantity <= 9_007_199_254_740_991:
        raise ServiceValidationError("Enter a positive whole-number quantity in Description.")
    return quantity


class KanDoTodoList(CoordinatorEntity, TodoListEntity):
    """Mirror Kan-Do items and send edits when the token permits them."""

    _attr_extra_state_attributes = {"kan_do_shopping_list": True}

    def __init__(self, entry, session):
        super().__init__(entry.runtime_data)
        self._attr_unique_id = entry.unique_id
        self._session = session
        self._url = entry.data[CONF_URL]
        self._token = entry.data[CONF_TOKEN]

    @property
    def name(self):
        """Use the current board name."""
        return self.coordinator.data.name

    @property
    def supported_features(self):
        """Advertise edits only for a write-enabled integration token."""
        return EDIT_FEATURES if self.coordinator.data.writable else TodoListEntityFeature(0)

    @property
    def todo_items(self):
        """Display quantities in Description when editing is enabled."""
        writable = self.coordinator.data.writable
        return [
            TodoItem(
                uid=item.id,
                summary=item.title if writable or not item.quantity else f"{item.title} · {item.quantity}",
                description=item.quantity if writable else None,
                status=TodoItemStatus.COMPLETED if item.checked else TodoItemStatus.NEEDS_ACTION,
            )
            for item in self.coordinator.data.items
        ]

    async def _write(self, method, item_id=None, fields=None):
        if not self.coordinator.data.writable:
            raise ServiceValidationError("Pair this list with a token that allows editing.")
        try:
            await async_write_item(self._session, self._url, self._token, method, item_id, fields)
        except KanDoError as err:
            raise HomeAssistantError(str(err)) from err

    async def async_create_todo_item(self, item):
        """Add an item, with a quantity of one if Description is empty."""
        await self._write("POST", fields={
            "title": item.summary, "quantity": _quantity(item.description),
        })
        await self.coordinator.async_refresh()

    async def async_update_todo_item(self, item):
        """Change only the values edited in Home Assistant."""
        previous = next((entry for entry in self.coordinator.data.items if entry.id == item.uid), None)
        if previous is None:
            raise ServiceValidationError("This shopping item is no longer on the list.")
        fields = {}
        if item.summary != previous.title:
            fields["title"] = item.summary
        if item.description != previous.quantity:
            fields["quantity"] = _quantity(item.description)
        checked = item.status == TodoItemStatus.COMPLETED
        if checked != previous.checked:
            fields["checked"] = checked
        if fields:
            await self._write("PATCH", item.uid, fields)
            await self.coordinator.async_refresh()

    async def async_delete_todo_items(self, uids):
        """Remove items from Kan-Do."""
        try:
            for uid in uids:
                await self._write("DELETE", uid)
        finally:
            await self.coordinator.async_refresh()
