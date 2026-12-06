"""A read-only Home Assistant to-do entity for a Kan-Do list."""

from homeassistant.components.todo import TodoItem, TodoItemStatus, TodoListEntity
from homeassistant.helpers.update_coordinator import CoordinatorEntity


async def async_setup_entry(hass, entry, async_add_entities):
    """Expose the configured shopping list as a to-do entity."""
    async_add_entities([KanDoTodoList(entry.runtime_data, entry.unique_id)])


class KanDoTodoList(CoordinatorEntity, TodoListEntity):
    """Mirror Kan-Do items and their checked state."""

    _attr_supported_features = 0

    def __init__(self, coordinator, unique_id):
        super().__init__(coordinator)
        self._attr_unique_id = unique_id

    @property
    def name(self):
        """Use the current board name."""
        return self.coordinator.data.name

    @property
    def todo_items(self):
        """Show quantities alongside item names."""
        return [
            TodoItem(
                uid=item.id,
                summary=f"{item.title} · {item.quantity}" if item.quantity else item.title,
                status=TodoItemStatus.COMPLETED if item.checked else TodoItemStatus.NEEDS_ACTION,
            )
            for item in self.coordinator.data.items
        ]
