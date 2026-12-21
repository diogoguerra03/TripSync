# Screenshot gallery

More views of the TripSync web app, in addition to the ones in the [README](../README.md#screenshots). All screenshots
are 1920 × 1080 and use synthetic seed data: the trips, expenses, bookings and checklists are demo records, not real
reservations or real spending. Trip cover photos come from Unsplash, with the attribution the app displays.

## Sign in

![Sign-in page with Continue with Google, email and password fields, a forgot-password link and a link to create an account.](screenshots/login.png)

Sign-in is handled by Supabase Auth (email and password, or Google). The fields are empty in this capture.

## Itinerary

![Itinerary for one day: six ordered activities and two unscheduled ideas next to a map with numbered markers; no routes are drawn yet.](screenshots/itinerary-map.png)

The same day before routes are requested. Routes are fetched on demand ("Show routes"), by walking or driving.

## Activity suggestions

![The Suggest activities dialog: choose up to three days, a pace (relaxed, balanced or intensive) and one to five interests.](screenshots/suggestions-form.png)

The request form. Suggestions come from deterministic rules applied to real place candidates; they do not use a
language model, and nothing is added to the itinerary until the user confirms.

## Expenses

![Expenses list: a summary of total spent, what you paid and your share, a budget bar showing the trip is over budget, and expenses grouped by date.](screenshots/expenses-list.png)

The expense list with the budget summary. Amounts are stored as integers in minor units.

![Expense balances: per-member paid and share amounts, a suggested payments panel saying everyone is settled, and an empty payment history.](screenshots/expenses-balances.png)

Balances and suggested payments. In this seed data the owner paid every expense and is the only participant in them, so nobody
owes anything and no transfer is suggested.

## Members

![Trip members: the owner and one other member, with an Invite button and an empty pending-invitations list.](screenshots/members.png)

One owner and any number of members. Invitations are listed here once sent.

## Photo credits

Trip cover photos are served by the Unsplash API, and the app shows the credit on each photo, as the
[Unsplash API guidelines](https://help.unsplash.com/en/articles/2511315-guideline-attribution) require. The credits
are visible in the screenshots. Photographers shown: Ken Cheung, Svetlana Gumerova, Jörg Angeli, David Köhler and
André Lergier, all on [Unsplash](https://unsplash.com/?utm_source=tripsync&utm_medium=referral). The sign-in
background is a CC0 photo by Jess Stubenbord from Wikimedia Commons (credits in
[frontend/assets/images/auth/CREDITS.md](../frontend/assets/images/auth/CREDITS.md)).
