"""Expose a Kan-Do shopping list in Home Assistant."""

from datetime import timedelta
import logging
from pathlib import Path

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.const import CONF_TOKEN, CONF_URL, Platform
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .client import KanDoError, ShoppingList, async_fetch_list

LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.TODO]


async def async_setup(hass, config):
    """Serve and register the shopping card with the dashboard frontend."""
    card_url = "/kando/shopping-card.js"
    integration_dir = Path(__file__).parent
    card_file = integration_dir / "www" / "shopping-card.js"
    icon_file = integration_dir / "brand" / "icon.png"
    await hass.http.async_register_static_paths([
        StaticPathConfig(card_url, str(card_file), cache_headers=False),
        StaticPathConfig("/kando/icon.png", str(icon_file), cache_headers=False),
    ])
    add_extra_js_url(hass, card_url)
    return True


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
