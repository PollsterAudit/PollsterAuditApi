# Mistakes on Wikipedia

Notes for one large edit, checked on 2026-12-22. Nothing here has been changed on Wikipedia yet. Our own
numbers for the next election and 2025 get fixed on the first update after an edit. The older pages are locked, so run the
"clean" workflow (`run-clean.yml`) once after editing those. That also forgets every report, so the older polls from Nanos go
back to the numbers from Wikipedia until they've all been downloaded again, which takes at least two days.

Dates are the last day of polling, which is how the tables list them.

## Confirmed

I compared each of these with the source that Wikipedia links to.

### [Next election](https://en.wikipedia.org/wiki/Opinion_polling_for_the_46th_Canadian_federal_election)

| Poll | Column | Wikipedia has | Should be |
| --- | --- | --- | --- |
| Nanos, 2026-12-11 | GPC, PPC | 3.4, 2.7 | 2.7, 3.4 |
| Nanos, 2026-12-04 | Margin of error | 3.1 | 3.0 |
| Nanos, 2026-11-27 | PPC | 3.9 | 3.7 |
| Nanos, 2026-11-27 | Margin of error | 3.1 | 3.0 |
| Nanos, 2026-11-06 | Sample size | 1,000 | 1,011 |
| Nanos, 2026-10-30 | NDP | 12.9 | 13.6 |
| Nanos, 2026-10-23 | GPC, PPC | 2.3, 2.0 | 2.0, 2.3 |
| Nanos, 2026-10-16 | PPC | 1.6 | 1.2 |
| Nanos, 2026-03-13 | LPC | 47.8 | 47.6 |
| Nanos, 2026-02-27 | BQ, GPC | 5.1, 4.9 | 4.9, 5.1 |
| Nanos, 2025-10-31 | Sample size | 924, which is only the decided voters | 1,060 |
| Nanos, 2025-09-19 | GPC | 3.2 | 3.4 |
| Nanos, 2025-05-23 | Sample size | 1,127 | 1,081 |
| Nanos, the 5 polls from 2025-05-02 to 2025-05-30 | Method | Telephone | Telephone and online. The reports say "hybrid telephone and online" |
| Abacus, 2026-12-20 | Last day | 2026-12-20 | 2026-12-15 |
| Abacus, 2026-09-23 | Sample size | 2,774 | 2,744 |
| Abacus, 2026-02-10 | Margin of error | 2 | 2.2 |
| Abacus, 2025-06-19 | Margin of error | 1.9 | 2.5 |
| EKOS, 2025-11-04 | Sample size, margin of error | 1,199 and 2.8, which are from the poll before it | 1,126 and 2.9 |
| Ipsos, 2026-04-07 | GPC | 2 | 3 |
| Leger, 2026-06-01 | GPC | 2 | 3 |
| Leger, 2025-11-03 | Last day | 2025-11-03 | 2025-11-02 |
| Probe Research, 2026-03-13, Manitoba | Last day | 2026-03-13 | 2026-03-17 |
| Research Co., 2026-02-05 | Last day | 2026-02-05 | 2026-02-06 |
| Liaison, 2026-07-18 | BQ, NDP, GPC, PPC, others | 5, 10, 1, 1, 0 | 6, 12, 2, 2, 1 |
| Liaison, 2026-06-27 | BQ, NDP, PPC | 5, 11, 1 | 6, 13, 2 |
| Liaison, 2026-06-06 | Sample size, margin of error | 1,526 and 2.51 | 1,000 and 3.1 |
| Liaison, 2026-05-31 | Sample size, margin of error | 1,526 and 2.51 | 1,000 and 3.1 |
| Liaison, 2026-05-31 | Last day | 2026-05-31 | 2026-05-30 |
| Liaison, 2026-04-25 | GPC | 3 | 2 |
| Liaison, 2025-11-04 | Last day | 2025-11-04 | 2025-11-03 |

The Liaison polls from 2026-07-18 and 2026-06-27 mix two charts. The LPC and CPC are from the one with decided voters, and the rest are from the one that
includes undecided voters.

These have the wrong link:

| Poll | Links to | Should link to |
| --- | --- | --- |
| Nanos, 2026-06-12 | An article from Abacus Data | https://nanos.co/wp-content/uploads/2026/06/PN-Political-Package-2026-06-12-FOR-RELEASE.pdf |
| Nanos, 2026-02-20 | A table on SharePoint | https://nanos.co/wp-content/uploads/2026/02/Political-Package-20260220klv038-FOR-RELEASE.pdf |
| Nanos, 2025-12-26 | A page that doesn't exist (404) | I couldn't find it |
| Nanos, 2025-12-19 | A page that doesn't exist (404) | I couldn't find it |
| Abacus, 2026-07-02 | The report from August 7th to 12th 2026 | I couldn't find it |
| Innovative, 2026-02-17, 2026-02-02, 2025-12-14, and 2025-12-01 | Files that don't exist (404) | I couldn't find them |
| Liaison, 2026-08-22 | The report from the week before, which ends on August 15th | I couldn't find it. The numbers are the same as that week too, so check those |

We only use the numbers from Nanos if Wikipedia has the same link, so fixing the first two also makes us use those reports.

### Older elections

| Page | Poll | Column | Wikipedia has | Should be |
| --- | --- | --- | --- | --- |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Abacus, 2025-04-21 | BQ | 7 | 6 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Ipsos, 2025-04-19 | Sample size | 1,001 | 1,000 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | EKOS, 2025-03-05 | Margin of error | 2.29 | 2.2 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Abacus, 2025-02-25 | Margin of error | 1.8 | 2.5 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Abacus, 2025-02-11 | PPC | 3 | 2 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Abacus, 2024-08-18 | GPC | 4 | 5 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Abacus, 2023-11-28 | GPC | 4 | 5 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | EKOS, 2023-09-24 | Last day | 2023-09-24 | 2023-09-20 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Abacus, 2023-09-13 | GPC | 3 | 4 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Nanos, 2021-12-10 | PPC | 6.7 | 4.7. The source has 5.7 four weeks later, after going up by 1.0 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Pallas, 2024-04-08, Quebec | Margin of error | 2, which is for all of Canada | About 3.7 for 700 people. The source only says that it's higher |
| [2021](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2021_Canadian_federal_election) | Research Co., 2021-09-19 | Sample size | 1,800, which includes 800 people from an extra poll of British Columbia | 1,000 |
| [2021](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2021_Canadian_federal_election) | Abacus, 2021-09-18 | GPC | 3 | 2 |
| [2021](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2021_Canadian_federal_election) | Research Co., 2021-08-09, British Columbia | GPC | 9 | 8 |
| [2019](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2019_Canadian_federal_election) | Abacus, 2019-09-22 | GPC | 10 | 11 |
| [2019](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2019_Canadian_federal_election) | Mainstreet, 2019-01-18 | Last day | 2019-01-18 | 2019-01-17 |
| [2019](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2019_Canadian_federal_election) | CROP, 2018-06-19, Quebec | GPC | 8 | 9 |
| [2019](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2019_Canadian_federal_election) | Abacus, 2017-11-14 | Margin of error | 2.6 | 2.5 |
| [2008](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2008_Canadian_federal_election) | Ipsos, 2008-10-02 | BQ | 11 | 10 |
| [2006](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2006_Canadian_federal_election) | Strategic Counsel, 2006-01-10 | Margin of error | 1500, which is the sample size | 2.5, and a sample size of 1,500 |
| [2006](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2006_Canadian_federal_election) | Léger, 2005-12-07 | Link | A report from November 10th 2005 | I couldn't find it |
| [2004](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2004_Canadian_federal_election) | Léger, 2004-05-31, Quebec | Margin of error | 1.8, which is for all of Canada | 3.1 |
| [2004](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2004_Canadian_federal_election) | Ekos, 2003-02-20, Alberta | Canadian Alliance | 32 | 30 |
| [2006](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2006_Canadian_federal_election) | Ipsos, 2005-12-08 | NDP | 15 | 16 |
| [2006](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2006_Canadian_federal_election) | Ipsos, 2005-04-21 | Sample size, margin of error | 1,000 and 3.1 | 2,000 and 2.2 |
| [2004](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2004_Canadian_federal_election) | Ipsos, 2004-01-15, British Columbia | Link | A report from Léger | I couldn't find it |
| [2004](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2004_Canadian_federal_election) | Ipsos, 2002-06-20 | PC | 10 | 16. Wikipedia's numbers only add up to 94% |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Nanos, 49 of the 54 polls from 2024-03-15 to 2025-03-21 | Method | Telephone, and online for 2024-05-31 | Telephone and online. The reports say "hybrid telephone and online" |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Nanos, 2024-06-28 | Margin of error | 2.9 | 3.0 |
| [2025](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2025_Canadian_federal_election) | Nanos, 2023-02-10 | Rolling | 1/2 | 1/4 |
| [2019](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2019_Canadian_federal_election) | Nanos, 2017-04-14 | Last day | 2017-04-14 | 2017-04-13 |
| [2015](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2015_Canadian_federal_election) | Nanos, 2015-10-10 | Link | The report from October 9th 2015 | I couldn't find it |
| [2015](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2015_Canadian_federal_election) | Nanos, 2015-07-31 | Rolling | 1/2 | 1/4 |
| [2015](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2015_Canadian_federal_election) | Nanos, 2012-07-12 | BQ, GPC | 4.4, 4.2 | 4.2, 4.4 |
| [2011](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2011_Canadian_federal_election) | Nanos, 2011-04-07 | NDP | 14.7 | 14.9 |
| [2008](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2008_Canadian_federal_election) | Nanos, 2008-09-12 | GPC | 9 | 8. Wikipedia's numbers add up to 101% |
| [2004](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2004_Canadian_federal_election) | Nanos (SES), 2002-07-02 | Last day | 2002-07-02 | 2002-08-02 |
| [2000](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2000_Canadian_federal_election) | Environics, 1999-11-01 | NDP | 10 | 13. The BQ has 13, so they're probably swapped |
| [2000](https://en.wikipedia.org/wiki/Opinion_polling_for_the_2000_Canadian_federal_election) | Environics, 1998-10-25 | Sample size | 2,000 | 2,002 |

For Nanos between 2010 and 2013, and in January 2006, Wikipedia mixes two numbers. The sample size is everyone, but the margin of
error is only for the people who decided. For example, 1,200 people have 2.8, and Wikipedia has 3.2. If we can read the report, the api has both numbers for everyone.

The GPC numbers from Abacus are the ones in the text of its articles. The charts are images, so I didn't compare those.

These are from Ireland:

| Election | Poll | Column | Wikipedia has | Should be |
| --- | --- | --- | --- | --- |
| Next | Ireland Thinks, 2026-10-02 | PBP–Solidarity | 3 | 2 |
| 2024 | Ipsos MRBI, 2020-06-14 | Fianna Fáil | 13 | 14 |
| 2020 | Behaviour & Attitudes, 2018-03-13 | Solidarity–PBP | 2 | 1 |
| 2020 | Behaviour & Attitudes, 2017-09-12 | Independent Alliance | 4 | 3 |

## Probably wrong

I couldn't open the source of these, or it doesn't settle it. Check them before changing anything.

### The numbers add up to too much

| Poll | Total |
| --- | --- |
| CROP, 1989-05-25, Quebec | 120% |
| Gallup, January 1965, Quebec | 110% |
| CROP, June 1980 | 109% |
| Millward Brown, 2018-02-14, Ireland | 106% |
| Léger, 1997-05-28, Quebec | 106% |
| Angus Reid, 1997-05-08, Quebec | 104% |
| Compass, 1997-04-25 | 104% |
| Gallup, July 1979 | 104% |

Totals up to 103% are left out, since that can be rounding.

Gallup in August 1953 only adds up to 88%, and Ipsos on 2001-03-10 to 93%, even though both have a number for others. Polls
without a number for others aren't in this list, since the smaller parties are just missing.

### The margin of error is too small for the sample size

| Poll | Sample size | Margin of error | Expected |
| --- | --- | --- | --- |
| Narrative Research, 2024-08-18, each Atlantic province | 300 to 400 | 2.6, which fits all 1,450 people | 4.9 to 5.7 |
| Corbett Communications, 2019-07-10, Ontario | 481 | 3 | 4.5 |
| Environics, 2001-01-15, Alberta | 221 | 2.7 | 6.6 |
| Sorecom, 1984-05-30, Quebec | 2,031 | 1.25 | 2.2 |

### The link is older than the poll, or it's for another poll

| Poll | Links to |
| --- | --- |
| Harris-Decima, 2007-11-12 | An article from 2007-10-03. The poll from 2007-10-03 has no source, so this link is probably in the wrong row |
| Decima, 2007-04-21 | An article from 2007-01-18 |
| Ipsos, 2004-02-12, Alberta | A release from 2004-01-23 |
| Ipsos, 2002-07-18, Alberta | A release from 2002-05-31 |
| Angus Reid, 2008-05-19 | The same article as Strategic Counsel on 2008-06-09 |
| Behaviour & Attitudes, 2016-12-13, Ireland | The report from November 2016 |
| Nanos, most of the weekly polls from 2016-10-07 to 2016-12-23 | The report from three months later. Its "3 Months Ago" column does have these numbers, so this could be on purpose |

### Two polls have the same numbers

One of them could've been copied by mistake. Polls from a few days apart are left out, since that's normal during a campaign. So
are 10 pairs from Gallup between 1950 and 1988, since whole percentages without a sample size often repeat.

- Ekos on 2008-09-30 and 2008-10-07, and on 2008-10-02 and 2008-10-09. Both are exactly a week apart, so several rows could've
  been copied
- Nanos on 2023-07-14 and 2023-08-11, and on 2022-12-30 and 2023-01-06
- Nanos on 2016-10-14 and 2016-11-11. Wikipedia matches the reports, so this could be a mistake by Nanos
- Harris-Decima on 2011-01-16 and 2011-02-27
- Strategic Counsel on 2005-12-03 and 2005-12-11

## The source is unclear

- **Nanos, 2026-10-30, GPC and PPC.** The text of the report has 1.9 and 2.7, and its chart has 2.7 and 1.9. Wikipedia uses the
  chart. We keep Wikipedia's numbers for these two.
- **Abacus, 2025-12-09, margin of error.** The report says 1.53, but 1,500 people is 2.53. Wikipedia has 2.53, so this is
  probably a typo by Abacus.
- **Angus Reid, 2026-01-26 and 2026-07-27, margin of error.** Wikipedia has 2.6 and 2.3, which fits the sample size. Both
  reports only say 2.
- **EKOS, 2021-01-27, sample size.** Wikipedia has 8,575. The report says 13,730, which is also what its margin of error of
  0.8 fits.
- **Nanos, 2023-07-21, NDP.** Wikipedia has 19.6, and the newspaper that it links to has 19.2.
- **Abacus, 2026-04-22, last day.** The report says it was from April 16th to 21st, but one of its own charts has April 22nd
  to 26th.
- **Liaison, the 6 polls from 2025-05-09 to 2025-07-25, link.** They all link to the report of the next poll, from August 6th to
  8th. Its text doesn't have their numbers. Its charts are images, so the older polls could be in those.

## Polls without a source

| Page | Polls |
| --- | --- |
| Next election | Abacus Data 2026-06-17 |
| 2025 | JL Partners 2025-04-16 |
| 2019 | MQO Research 2019-01-27, regional |
| 2008 | Harris-Decima 2008-09-24, 2008-03-16 and 2007-10-03, Decima 2007-03-25 and 2006-09-04, Strategic Counsel 2008-04-13 and 2008-02-17, Environics 2006-10-12, Ipsos 2006-08-24 |
| 2006 | 95 polls |
| 2004 | Nanos 2004-06-18, 2004-06-16 and 2004-06-07, Ekos 2001-12-12, and two regional ones from Nanos on 2004-06-24 |
| 1997 | Angus Reid 1995-11-01, regional |
| Ireland, 2020 | Survation 2020-02-02, Ireland Thinks 2019-12-24 |

## Dead links

277 links go to a page that doesn't exist anymore, and 18 to a website that doesn't. The ones with the most:

| Website | Dead links |
| --- | --- |
| mainstreetresearch.ca | 50 |
| leger360.com | 35. I didn't open 81 other ones, since it limits downloads |
| canada.com | 34 |
| campaignresearch.ca | 20 |
| ipsos-na.com | 18 |
| legermarketing.wpenginepowered.com | 17 |
| businesspost.ie | 17 |
| nanos.co | 13 |

Nothing answers at poll.forumresearch.com (87 links), sesresearch.com (28), and ekoselection.com (27) either. Most of these
could link to a copy from the Internet Archive. Our own checks already look for one, except for Nanos.

## Looks wrong, but isn't

These match their source, so leave them alone.

- Angus Reid on 2021-04-25 adds up to 103% because of rounding.
- Angus Reid on 2026-07-27 has a sample size of 1,769. Its report says that this is everyone who's decided or leaning, and
  1,770 is everyone. Discord still gets a message about this one.
- Campaign Research on 2019-10-19 and 2019-10-20, Ipsos on 2012-04-05, and Angus Reid on 2023-06-03 have a small margin of
  error, but that's what the pollster published.
- Ipsos on 2017-03-30 and 2017-09-27, and Liaison on 2026-10-17 and 2026-10-31, really do have the same numbers.

## How these were found

Discord gets a message whenever a report doesn't match. For the next election, that covers the 14 pollsters that have their own
parser. The links of every other poll are compared by a shared parser, and I read the report of each difference before adding it
here. The next differences end up in `_saved/checked/` on the `api` branch, without a message. The rest came from checking every saved poll for its total, its margin of error, links that are older
than the poll or shared by two polls, and repeated numbers. That doesn't find a wrong number that still looks normal, so there
could be more in the older elections, and in reports that only have images.
