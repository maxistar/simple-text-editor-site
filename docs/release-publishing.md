# Publishing release information on the website

The website's `/changelog/` page is generated from every published stable GitHub Release in `maxistar/TextPad`. Each entry reads its version identity and English notes from the same immutable TextPad tag. The list can include a release that is published on GitHub and uploaded to Google Play Internal but has not yet been promoted to Google Play production.

The current release shown on `/download/` is selected separately in `src/data/release.json`:

```json
{
  "currentTag": "v1.31.5"
}
```

After the matching release has been promoted to Google Play production, update `currentTag` to that exact tag. Do not select a tag only because it is the newest GitHub Release. Then run `npm run build`, review the generated Download and Changelog pages, and commit the pointer update. Release data is fetched into an ignored generated file during `npm run dev` and `npm run build`; the published website itself does not make release-data requests at runtime.
