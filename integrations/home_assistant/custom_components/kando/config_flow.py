"""Configure a read-only Kan-Do shopping list in Home Assistant."""

import voluptuous as vol

from homeassistant import config_entries
from homeassistant.const import CONF_TOKEN, CONF_URL
from homeassistant.helpers import selector
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .client import KanDoAuthError, KanDoError, async_fetch_list, normalize_url
from .const import DOMAIN


class KanDoConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Set up one Kan-Do list per config entry."""

    VERSION = 1

    async def async_step_user(self, user_input=None):
        """Validate the server URL and board-scoped token."""
        errors = {}
        if user_input is not None:
            try:
                url = normalize_url(user_input[CONF_URL])
            except ValueError:
                errors[CONF_URL] = "invalid_url"
            else:
                token = user_input[CONF_TOKEN].strip()
                try:
                    board = await async_fetch_list(async_get_clientsession(self.hass), url, token)
                except KanDoAuthError:
                    errors["base"] = "invalid_auth"
                except KanDoError:
                    errors["base"] = "cannot_read_list"
                else:
                    await self.async_set_unique_id(f"{url}#{board.id}")
                    self._abort_if_unique_id_configured()
                    return self.async_create_entry(
                        title=board.name, data={CONF_URL: url, CONF_TOKEN: token},
                    )

        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema({
                vol.Required(CONF_URL): selector.TextSelector(
                    selector.TextSelectorConfig(type=selector.TextSelectorType.URL)
                ),
                vol.Required(CONF_TOKEN): selector.TextSelector(
                    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
                ),
            }),
            errors=errors,
        )
