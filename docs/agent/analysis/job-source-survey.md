# Job source survey (Task 5.1)

Checked 2026-12-15 with the `LeadEngineBot` user agent. The worker repeats the technical part of this check for every source; terms are read by a person.

| Source | robots.txt | How it can be read | Posted date | Terms | Result |
| --- | --- | --- | --- | --- | --- |
| H-E-B (careers.heb.com) | Allowed, 5 s delay | iCIMS Jibe job list, newest first. Its sitemap lists URLs on another company's host, so it isn't used. | Yes | heb.com/terms refused our reader: **review by hand** | On |
| DHL (careers.dhl.com) | Job pages allowed | Sitemap + structured job pages | Yes | No terms page found: **review by hand** | On |
| UPS (jobs-ups.com) | Job pages allowed | Sitemap + structured job pages | Yes | ups.com terms limit copying and reuse; unclear whether they cover this site: **review by hand** | On |
| Target (corporate.target.com) | Allowed | Sitemap + structured job pages (its Workday site refuses automated readers) | Yes | [Prohibit](https://www.target.com/c/terms-conditions/-/N-4sr7l) data mining and scraping | Off until cleared |
| FedEx (careers.fedex.com) | Allowed | Sitemap + structured job pages | Yes | [fedex.com terms](https://www.fedex.com/en-us/terms-of-use.html) prohibit automated inquiry | Off until cleared |
| Trabajo.org (us.trabajo.org) | Job pages allowed, 1 s delay | List pages + structured job pages | Yes | [Prohibit](https://us.trabajo.org/legal/terms) automated use | Off until cleared |
| Jooble (jooble.org) | Website terms prohibit bots | Official API, 100 requests a day on the free plan | **No**, only "updated" | API use agreed with Jooble (owner, 2026-12-15) | On; postings are undated |

This records what the pages say; it is not legal advice.

## First live runs

| Source | Requests | Time | Read | Fresh warehouse jobs | Too old | Not relevant | With a contact |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H-E-B | 32 | 2 min 37 s | 314 | 5 | 0 | 309 | 0 |
| UPS | 14 | 28 s | 10 | 3 | 6 | 1 | 0 |
| DHL | 200 (limit; 30 pages left for the next run) | 6 min 40 s | 181 | 90 | 56 | 34 | 0 |

One more DHL posting has no posted date in its structured data and is listed as undated. None of the 99 stored postings names a hiring contact, so Task 5.3 (company pages, then Apollo) is what will supply them.
