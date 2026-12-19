// The venues shown on the display.
//
// `sources` are tried in order and the first one that returns events wins.
// Each entry names a module in scraper/sources/ plus its per-venue options.
//
// Optional filters, applied after scraping (all are regular expressions):
//   only.spaces      keep only events in a matching room
//   skip.spaces      drop events in a matching room
//   skip.categories  drop events whose category matches
//   skip.titles      drop events whose title matches
// A source entry may have its own `only` / `skip`, used instead of the venue's
// when that source supplies the events.
//
// Royal Albert Hall, Southbank Centre and The O2 refuse automated requests to
// their own sites, so they are read from the Ticketmaster Discovery API and
// need TICKETMASTER_API_KEY to be set.

export const VENUES = [
  {
    id: 'roundhouse',
    name: 'Roundhouse',
    area: 'Camden',
    sources: [{ use: 'roundhouse' }],
    skip: { categories: /workshops|^other$/i },
  },
  {
    id: 'barbican',
    name: 'Barbican',
    area: 'City of London',
    sources: [{ use: 'barbican' }],
    skip: { categories: /cinema|tours/i, titles: /\btour of\b|\brelaxed view\b/i },
  },
  {
    id: 'royal-albert-hall',
    name: 'Royal Albert Hall',
    area: 'Kensington',
    sources: [{ use: 'ticketmaster', options: { venues: [{ keyword: 'Royal Albert Hall' }] } }],
    skip: { titles: /\btour of the hall\b|\bguided tour\b|\bafternoon tea\b/i },
  },
  {
    id: 'brixton-academy',
    name: 'Brixton Academy',
    area: 'Brixton',
    sources: [{ use: 'amg', options: { slug: 'o2academybrixton' } }],
  },
  {
    id: 'alexandra-palace',
    name: 'Alexandra Palace',
    area: 'Muswell Hill',
    sources: [{ use: 'allypally' }],
    // Leaves out ice-rink sessions and hockey, and the foyer classes and grotto.
    only: { spaces: /great hall|theatre|west hall|park/i },
  },
  {
    id: 'southbank-centre',
    name: 'Southbank Centre',
    area: 'South Bank',
    sources: [
      {
        use: 'ticketmaster',
        options: {
          venues: [
            { keyword: 'Southbank Centre' },
            { keyword: 'Royal Festival Hall' },
            { keyword: 'Queen Elizabeth Hall' },
            { keyword: 'Purcell Room' },
          ],
        },
      },
    ],
  },
  {
    id: 'o2-arena',
    name: 'The O2 Arena',
    area: 'Greenwich',
    sources: [{ use: 'ticketmaster', options: { venues: [{ keyword: 'The O2', name: '^the o2( arena)?$' }] } }],
  },
  {
    id: 'eventim-apollo',
    name: 'Eventim Apollo',
    area: 'Hammersmith',
    sources: [{ use: 'eventimapollo' }],
  },
  {
    id: 'forum-kentish-town',
    name: 'O2 Forum Kentish Town',
    area: 'Kentish Town',
    sources: [{ use: 'amg', options: { slug: 'o2forumkentishtown' } }],
  },
  {
    id: 'shepherds-bush-empire',
    name: "O2 Shepherd's Bush Empire",
    area: "Shepherd's Bush",
    sources: [{ use: 'amg', options: { slug: 'o2shepherdsbushempire' } }],
  },
  {
    id: 'here-outernet',
    name: 'HERE at Outernet',
    area: 'Tottenham Court Road',
    sources: [{ use: 'here' }],
  },
  {
    id: 'union-chapel',
    name: 'Union Chapel',
    area: 'Islington',
    sources: [{ use: 'unionchapel' }],
    skip: { titles: /guided tour/i, categories: /workshop/i, spaces: /\bbar\b/i },
  },
];

export const venueById = (id) => VENUES.find((v) => v.id === id);
