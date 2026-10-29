# Property Editor Examples

Four example property editors for Optimizely CMS content properties.

## Setup

1. Install the app on your CMS instance.
2. To use the **Coordinate Picker**, open the app settings and enter a
   **Google Maps API key** with the Maps Static API and Geocoding API enabled, then click **Save**.
   The other editors need no configuration.
3. The editors are registered for `string` properties: **Color Picker**,
   **Coordinate Picker**, **Icon Picker** (`shortstring` format) and
   **Embed Preview**.

## Stored values

| Editor | Stored value |
|---|---|
| Color Picker | Hex color, for example `#1F3A5F` |
| Coordinate Picker | JSON with `lat` and `lng` |
| Icon Picker | The icon name |
| Embed Preview | JSON with the embed URL and display options |
