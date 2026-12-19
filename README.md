<img src="assets/icon.svg" width="64" height="64" alt="">

# WOLDNTRMNL

Created in [T3 Code](https://t3.codes).

A private plugin for the [TRMNL](https://trmnl.com) e-ink display that shows what's on at London venues. Each time the plugin comes up in the playlist it picks one venue and lists that venue's events for the next three to six months.

![The plugin on a TRMNL, showing the Roundhouse](assets/screenshot.png)

The venues: Roundhouse, Barbican, Royal Albert Hall, Brixton Academy, Alexandra Palace, Southbank Centre, The O2 Arena, Eventim Apollo, O2 Forum Kentish Town, O2 Shepherd's Bush Empire, HERE at Outernet and Union Chapel.

## How it works

1. **Collect.** Once a day a GitHub Actions workflow ([update-listings.yml](.github/workflows/update-listings.yml)) reads each venue's listings and writes them to one small file, `events.json`, on this repository's `data` branch.
2. **Poll.** TRMNL fetches that file when the plugin is about to be shown.
3. **Pick.** A script that runs on TRMNL's servers ([transform.js](plugin/src/transform.js)) chooses the venue. It deals from a shuffled deck kept in the plugin's saved state, so every venue has a turn before any venue repeats.
4. **Fit.** The markup measures the screen and lists as many events as fit. When a venue has more than fit, the events left out are spread evenly, so every month is still represented. The bottom bar says how many are shown ("36 of 60 events").

It works full screen and in every mashup slot, on the original TRMNL and the TRMNL X.

## Set up

Private plugins need TRMNL's Developer edition.

### 1. Publish the listings

1. Push this repository to GitHub.
2. Add a Ticketmaster key (see [below](#ticketmaster-key)) as a repository secret named `TICKETMASTER_API_KEY`: **Settings → Secrets and variables → Actions → New repository secret**.
3. Run the workflow once: **Actions → Update listings → Run workflow**. After that it runs every morning.
4. Let TRMNL read the file. Either:
   - make the repository public, and there is nothing more to do; or
   - keep it private and give TRMNL a read-only token. Create a fine-grained personal access token (**GitHub → Settings → Developer settings → Fine-grained tokens**) limited to this repository with **Contents: Read-only**. It goes into the plugin in step 2.

The file is then at `https://raw.githubusercontent.com/<owner>/<repo>/data/events.json`.

### 2. Install the plugin

1. Build the archive:

   ```sh
   npm install
   npm run package        # writes dist/whats-on.zip
   ```

   The polling address comes from [settings.yml](plugin/src/settings.yml). To build for a different one, use `npm run package -- --url https://…/events.json`.
2. In TRMNL, open **Plugins → Private Plugin**, choose **Import new** and select `dist/whats-on.zip`. TRMNL creates the plugin and adds it to your playlist.
3. Private repository only: open the new plugin's settings and put the token in **Polling Headers**:

   ```
   authorization: Bearer github_pat_…
   ```

4. Adjust the plugin's settings if you like:

   | Setting | What it does |
   | --- | --- |
   | Months ahead | How far ahead to list: 3, 4, 5 or 6 months. |
   | List style | "More events" uses narrow columns and shortens long titles. "Longer titles" uses wide columns and lists fewer events. |
   | Venues | Which venues to rotate through. Empty means all of them. |

TRMNL refreshes a plugin no more than once every 15 minutes. If your playlist returns to this plugin sooner than that, it shows the same venue again.

### Ticketmaster key

The Royal Albert Hall, Southbank Centre and The O2 turn away automated visitors on their own websites, so those three are read from the [Ticketmaster Discovery API](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) instead. A key is free: register at [developer.ticketmaster.com](https://developer.ticketmaster.com/), create an app and copy its Consumer Key.

Without a key those three venues have no events and are left out of the rotation; the other nine work as normal. With a key they list what Ticketmaster knows about, which may be less than the venue's own programme.

## Working on it

Node 20 or newer.

| Command | What it does |
| --- | --- |
| `npm run scrape` | Collect every venue into `public/events.json`. Add `-- --only roundhouse,barbican` for some. Set `TICKETMASTER_API_KEY` in the environment for the three Ticketmaster venues. |
| `npm run preview` | Render the plugin from `public/events.json` into `preview/*.png`, the way TRMNL would. Options: `-- --venue barbican --device og\|x\|all --layout full\|half_horizontal\|half_vertical\|quadrant\|all --wide`. |
| `npm test` | Unit tests, plus layout tests that load the real markup in a browser and check nothing overflows. |
| `npm run package` | Build `dist/whats-on.zip` for TRMNL. |

Preview and the layout tests need a browser once: `npx playwright install chromium`.

The plugin itself is the seven files in [plugin/src](plugin/src). That folder is laid out the way TRMNL's [GitHub Sync](https://help.trmnl.com/en/articles/15977899-github-sync) expects (folder `plugin`), should you want to connect it later.

### Where the listings come from

| Venue | Source |
| --- | --- |
| Roundhouse | roundhouse.org.uk listing pages |
| Barbican | barbican.org.uk art-form pages (cinema and tours left out) |
| Brixton Academy, O2 Forum Kentish Town, O2 Shepherd's Bush Empire | academymusicgroup.com event search |
| Alexandra Palace | alexandrapalace.com listing (Great Hall, Theatre, West Hall and Park) |
| Eventim Apollo | eventimapollo.com events page |
| HERE at Outernet | hereldn.com events page |
| Union Chapel | unionchapel.org.uk listing (the chapel, not the bar) |
| Royal Albert Hall, Southbank Centre, The O2 Arena | Ticketmaster Discovery API |

Venues and their filters are configured in [scraper/venues.mjs](scraper/venues.mjs); each source is one file in [scraper/sources](scraper/sources). A run makes fewer than a hundred requests in all, one at a time per site with a pause between them, and identifies itself as a script.

### When a venue stops updating

A venue whose source fails keeps the events from the last good run, so the display never goes blank. The workflow run shows a warning naming the venue, and once the listings are more than three days old the plugin's bottom bar shows "updated 14 Mar".

To repair a source after a site redesign:

```sh
node scraper/try.mjs union-chapel                                   # run one venue's source and print what it finds
node scripts/inspect-page.mjs https://unionchapel.org.uk/whats-on   # show how the page's listing cards are built
```

To add a venue, add an entry to `scraper/venues.mjs` and the same id to the `venues` options in `plugin/src/settings.yml`. A test checks the two lists match.

## Known limits

- Events without a date, and cancelled or postponed events, are not listed. Dates of the same show within a week of each other are merged into one row ("12–16").
- The three Ticketmaster venues only list what Ticketmaster carries.
- Listings are a day old at most; a show announced this afternoon appears tomorrow.
- Venue websites change. When one does, that venue goes stale until its source is repaired.
