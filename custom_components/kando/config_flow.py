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
        return await self._configure("user", user_input)

    async def async_step_reconfigure(self, user_input=None):
        """Replace the address or token for the same shopping list."""
        return await self._configure("reconfigure", user_input)

    async def _configure(self, step_id, user_input):
        entry = self._get_reconfigure_entry() if step_id == "reconfigure" else None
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
                    data = {CONF_URL: url, CONF_TOKEN: token, "board_id": board.id}
                    if entry is not None:
                        previous_board = entry.data.get("board_id") or entry.unique_id.rsplit("#", 1)[-1]
                        if board.id != previous_board:
                            errors["base"] = "wrong_list"
                        else:
                            return self.async_update_reload_and_abort(entry, data_updates=data)
                    else:
                        await self.async_set_unique_id(f"{url}#{board.id}")
                        self._abort_if_unique_id_configured()
                        return self.async_create_entry(title=board.name, data=data)

        return self.async_show_form(
            step_id=step_id,
            data_schema=vol.Schema({
                vol.Required(CONF_URL, default=entry.data[CONF_URL] if entry else vol.UNDEFINED):
                    selector.TextSelector(
                        selector.TextSelectorConfig(type=selector.TextSelectorType.URL)
                    ),
                vol.Required(CONF_TOKEN): selector.TextSelector(
                    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
                ),
            }),
            errors=errors,
        )
