# Selenium Failure Error Lens

Static website for GitHub Pages that:

1. Accepts a GitHub Actions workflow run URL and a PAT token.
2. Fetches all jobs for that run (with pagination).
3. Filters jobs to those with a failed step matching `Run selenium tests` (or your custom step name).
4. Downloads each matching job log archive.
5. Extracts JavaScript-style errors (`TypeError`, `ReferenceError`, `Error: ...`, etc.).
6. Groups and displays unique errors with all jobs that contain each error.

## Host On GitHub Pages

1. Push these files to your repository root.
2. In repository settings, open **Pages**.
3. Set source to your main branch and root folder.
4. Save, then open the published URL.

## Required PAT Scopes

For private repositories, ensure the token can read Actions data:

- `repo` (classic token) or repository read permissions (fine-grained)
- `actions:read`

For public repositories, minimum read access is typically enough.

## Notes

- The app is 100% client-side and does not send your PAT anywhere except GitHub API requests from your browser.
- Logs endpoint returns a ZIP file. The app uses JSZip from CDN to parse it in-browser.
- If direct step extraction fails, you can keep fallback enabled to scan the whole job log.

## Debug Features Included

- API request/response status logging
- Pagination progress logging
- Step extraction diagnostics (start/end positions)
- Regex extraction diagnostics
- Optional raw log retention in memory
- Dry run mode (skip log downloads)
- Toggle for strict/contains step matching and case sensitivity
