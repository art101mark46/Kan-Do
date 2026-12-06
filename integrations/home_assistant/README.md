# Kan-Do for Home Assistant

<img src="../../kan-do-icon.png" alt="Kan-Do logo" width="80">

Kan-Do can mirror a shopping board in Home Assistant as a to-do list. It displays quantities and checked status and refreshes every 30 seconds. Read-only pairing is the default.

## Install from Marketplace

1. In Home Assistant 2026.11 or newer, open **Settings → Marketplace → Add from link**.
2. Enter `https://github.com/art101mark46/Kan-Do`. Connect GitHub when Marketplace prompts and select **Integration** if asked for a type.
3. Open Kan-Do in Marketplace and select **Install**.

Home Assistant loads a first install with a config flow without a restart. Marketplace may prompt for a Home Assistant restart after updating or uninstalling an already-loaded custom integration.

## Connect a shopping board

1. Open the shopping board in the Kan-Do web app as its owner. Select **Share**, then expand **Home Assistant**, select **Generate token**, and copy the token.
2. In Home Assistant, open **Settings → Devices & services → Add integration → Kan-Do**.
3. Enter the Kan-Do base URL that Home Assistant can reach, such as `http://192.168.1.10:5000`, and paste the token.
4. Open Home Assistant's **To-do lists** panel or add a To-do list card and select your Kan-Do entity.

Pairing takes effect immediately. Each token is limited to the selected list. To add, rename, check off or remove items from Home Assistant, select **Allow Home Assistant to edit this list with the new token** before generating or replacing the token. An existing read-only connection can use **Reconfigure** in Home Assistant to switch tokens. Enter a whole-number quantity in the Home Assistant item’s **Description** field. Items removed from Home Assistant are deleted from the board. Kan-Do shows the token only when it is created. Use HTTPS if the connection leaves a trusted local network.

## Add the shopping dashboard card

After installing or updating the integration, follow any restart prompt in Home Assistant and reload your dashboard. In dashboard edit mode, choose **Add card → Kan-Do Shopping**. The integration loads the card automatically.

Use **Shopping list** to switch between Kan-Do and native Home Assistant to-do lists. The card keeps items in the list you choose. Use **Add** and the checkbox for quick shopping, and expand **Checked off** to see completed items. For a Kan-Do list paired with editing access, the card exposes a separate quantity field and **+ / −** buttons. A native Home Assistant list uses the actions it supports and retains its own descriptions.

To customize a card, open the dashboard editor and select **Edit** on that card. The visual editor lets you change the title, hide the title or logo independently, and choose the list shown when the card first opens. Hiding both removes the header entirely. Leave the title blank for **Shopping**. These settings are per card. To dedicate a card to one list, select **Shopping list** and turn on **Single-list mode**. On lists that allow editing, select **Edit** next to an item to rename it without changing its quantity or checked status.

To disconnect a board, select **Revoke access** in Kan-Do. To reconnect, select **Replace token**, then use the Kan-Do integration's **Reconfigure** menu in Home Assistant and enter the replacement. The earlier preview's environment variables are superseded by this setup.
