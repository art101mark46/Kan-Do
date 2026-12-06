"""Expose a Kan-Do shopping list in Home Assistant."""

from datetime import timedelta
import logging

from homeassistant.const import CONF_TOKEN, CONF_URL, Platform
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .client import KanDoError, ShoppingList, async_fetch_list

LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.TODO]


async def async_setup_entry(hass, entry):
    """Set up and poll the shopping list."""
    session = async_get_clientsession(hass)

    async def fetch() -> ShoppingList:
        try:
            return await async_fetch_list(session, entry.data[CONF_URL], entry.data[CONF_TOKEN])
        except KanDoError as err:
            raise UpdateFailed(str(err)) from err

    coordinator = DataUpdateCoordinator(
        hass, LOGGER, config_entry=entry, name="Kan-Do shopping list",
        update_method=fetch, update_interval=timedelta(seconds=30), always_update=False,
    )
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass, entry):
    """Unload the list platform."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
