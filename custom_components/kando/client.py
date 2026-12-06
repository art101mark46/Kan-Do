"""Read the single shopping list exposed by a Kan-Do server."""

from dataclasses import dataclass
from urllib.parse import quote, urlsplit

from aiohttp import ClientError, ClientSession, ClientTimeout


class KanDoError(Exception):
    """The shopping list could not be read."""


class KanDoAuthError(KanDoError):
    """The server rejected the integration token."""


@dataclass(frozen=True)
class ShoppingItem:
    """A Kan-Do shopping item."""

    id: str
    title: str
    quantity: str | None
    checked: bool


@dataclass(frozen=True)
class ShoppingList:
    """The shopping list assigned to this integration."""

    id: str
    name: str
    items: tuple[ShoppingItem, ...]
    writable: bool


def normalize_url(value: str) -> str:
    """Check and normalize a Kan-Do server URL."""
    value = value.strip().rstrip("/")
    url = urlsplit(value)
    if (
        url.scheme not in ("http", "https")
        or not url.hostname
        or url.username is not None
        or url.password is not None
        or url.query
        or url.fragment
    ):
        raise ValueError("Enter a Kan-Do HTTP or HTTPS base URL.")
    return value


def _decode_list(data: object) -> ShoppingList:
    """Validate the wire format before updating the entity."""
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("id"), str)
        or not data["id"]
        or not isinstance(data.get("name"), str)
        or not isinstance(data.get("items"), list)
    ):
        raise KanDoError("Kan-Do returned an invalid shopping list.")

    items = []
    for entry in data["items"]:
        if (
            not isinstance(entry, dict)
            or not isinstance(entry.get("id"), str)
            or not entry["id"]
            or not isinstance(entry.get("title"), str)
            or not isinstance(entry.get("checked"), bool)
            or (entry.get("quantity") is not None and not isinstance(entry["quantity"], str))
        ):
            raise KanDoError("Kan-Do returned an invalid shopping item.")
        items.append(
            ShoppingItem(entry["id"], entry["title"], entry.get("quantity"), entry["checked"])
        )
    return ShoppingList(data["id"], data["name"], tuple(items), data.get("writable") is True)


FEED_PATH = "/api/integrations/home-assistant/shopping-list"


async def async_fetch_list(session: ClientSession, url: str, token: str) -> ShoppingList:
    """Fetch one list, without forwarding credentials through redirects."""
    try:
        async with session.get(
            f"{url}{FEED_PATH}",
            headers={"Authorization": f"Bearer {token}"},
            allow_redirects=False,
            timeout=ClientTimeout(total=10),
        ) as response:
            if response.status == 401:
                raise KanDoAuthError("Kan-Do rejected the integration token.")
            if response.status == 404:
                raise KanDoError("The Kan-Do shopping list is unavailable.")
            if response.status != 200:
                raise KanDoError(f"Kan-Do returned HTTP {response.status}.")
            return _decode_list(await response.json())
    except (ClientError, TimeoutError, ValueError):
        raise KanDoError("Could not read the shopping list from Kan-Do.") from None

async def async_write_item(session, url, token, method, item_id=None, fields=None):
    """Send a board-scoped shopping item edit to Kan-Do."""
    path = f"{url}{FEED_PATH}/items"
    if item_id is not None:
        path += "/" + quote(item_id, safe="")
    try:
        async with session.request(
            method, path, json=fields, headers={"Authorization": f"Bearer {token}"},
            allow_redirects=False, timeout=ClientTimeout(total=10),
        ) as response:
            if response.status in (201, 204):
                return
            if response.status == 403:
                raise KanDoError("Pair this list with a token that allows editing.")
            if response.status == 404:
                raise KanDoError("The shopping list or item is no longer available.")
            raise KanDoError(f"Kan-Do could not save the item (HTTP {response.status}).")
    except (ClientError, TimeoutError):
        raise KanDoError("Could not save the shopping item in Kan-Do.") from None
