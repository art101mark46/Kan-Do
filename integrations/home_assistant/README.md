# Kan-Do for Home Assistant

This preview mirrors one Kan-Do shopping board in Home Assistant as a read-only to-do list. It displays quantities and checked status and refreshes every 30 seconds. Changes are made in Kan-Do.

## Enable the Kan-Do endpoint

Use a Kan-Do build containing this integration endpoint. Set these variables on its container.

- `HOME_ASSISTANT_BOARD_ID` is the shopping board ID. In Kan-Do, use **Export JSON** and find the `id` for the shopping board in `projects`. Keep the export private.
- `HOME_ASSISTANT_TOKEN` is a new random token dedicated to this list. Generate it with `openssl rand -hex 32` and keep it private.

Restart Kan-Do after setting the variables. The token provides read-only access to this board through the dedicated integration endpoint. Use HTTPS if the connection leaves a trusted local network.

## Add the integration to Home Assistant

1. Copy the `custom_components/kando` directory into your Home Assistant configuration directory and restart Home Assistant.
2. Under **Settings → Devices & services**, select **Add integration** and search for **Kan-Do**.
3. Enter the Kan-Do base URL that Home Assistant can reach, such as `http://192.168.1.10:5000`, and the integration token.
4. Open Home Assistant’s **To-do lists** panel to find the board, or add a To-do list card and select its Kan-Do entity.

If access needs to be revoked, remove the token from the Kan-Do container and restart it. To rotate the token, update Kan-Do, then remove and re-add the Home Assistant integration with the replacement.
