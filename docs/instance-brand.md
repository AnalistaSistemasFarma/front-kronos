# Installation brand

The same code can run for another company as a separate installation. That installation shows its own name, logo, icons and colors. The brand lives in a folder **outside the repository** and is read when the server starts. Do not commit names, logos or colors of a company.

Without `INSTANCE_BRAND_DIR` the application behaves exactly as always.

## Set it up

1. Create a folder with `brand.json` and the images.
2. Set `INSTANCE_BRAND_DIR` to the absolute path of the folder, in the environment of the server.
3. Restart the server. A new build is not needed.
4. Look for `[instance-brand]` in the log: a refused file or value is reported there.

```json
{
  "name": "Acme Robotics",
  "shortName": "Acme",
  "productLine": "",
  "organization": "Acme Robotics",
  "description": "",
  "colors": { "primary": "#c2410c", "secondary": "" },
  "images": {
    "logoLight": "logo-light.svg",
    "logoDark": "logo-dark.svg",
    "documentLogo": "logo-light.png",
    "documentLogoDark": "logo-dark.png",
    "icon": "icon-512.png",
    "icon192": "icon-192.png",
    "iconMaskable": "icon-maskable-512.png",
    "appleTouchIcon": "apple-touch-icon.png",
    "favicon": "favicon.png",
    "badge": "badge-96.png"
  }
}
```

| Field | Use |
| --- | --- |
| `name` (required) | Replaces "SynerLink" in the tab, the installed app, screens, notifications, e-mails and documents. Letters, digits, spaces and `. , _ -`. |
| `shortName` | Name under the app icon. Default: `name`. |
| `productLine` | Small line under the logo of the login. Empty: no line. |
| `organization` | Replaces the name of the organization in footers and documents. Default: `name`. |
| `colors.primary` (required) | Backgrounds and accents. Buttons use it darkened until white text reads (WCAG AA). |
| `colors.secondary` | Color of the buttons, if it must be different. |
| `logoLight`, `logoDark` | Screen logo for light and dark backgrounds. SVG or PNG, about 2.8:1 with its margins. |
| `documentLogo`, `documentLogoDark` | PNG for e-mails, PDF, Excel and PowerPoint, about 4.8:1 (880 x 184). |
| `icon`, `icon192`, `iconMaskable`, `appleTouchIcon`, `favicon`, `badge` | PNG of 512, 192, 512, 180, 64 and 96 px. `badge` is white on transparent. |

A missing image uses the closest one of the same brand, or the name as text. It never shows the logo of another company.

## Limits

- Only file names inside the folder: no subfolders, no links to other places.
- PNG, JPG, WebP, ICO and SVG, up to 1 MB; the content must match the extension.
- An SVG may only have shapes, gradients and text. One with scripts, styles, events or external references is refused.

## For developers

- Write a visible name with `brandText('… SynerLink …')` or `brandName()` (`lib/brand/config.ts`). A test fails if a screen writes it directly.
- To add a public file with the logo, list it in `lib/brand/paths.ts` and in the matcher of `middleware.ts`.
