# Kan-Do for Home Assistant

Kan-Do can mirror a shopping board in Home Assistant as a read-only to-do list. It displays quantities and checked status and refreshes every 30 seconds.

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

Pairing takes effect immediately. Each token allows Home Assistant to read only the selected list. Kan-Do shows the token only when it is created. Use HTTPS if the connection leaves a trusted local network.

To disconnect a board, select **Revoke access** in Kan-Do. To reconnect, select **Replace token**, then use the Kan-Do integration's **Reconfigure** menu in Home Assistant and enter the replacement. The earlier preview's environment variables are superseded by this setup.
