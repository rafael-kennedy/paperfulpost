-- The December 15 price list, chosen by Rafael on 2026-12-29 19:30 UTC
-- (plan 0013). Cents. A request keeps the lines it was charged, so these
-- rows price only what is created from now on. release_postage is the USPS
-- Priority Mail Flat Rate Envelope Commercial price (what Click-N-Ship
-- charges), $11.97, from the Time-Limited 2026 Price Change Notice 123,
-- effective 2026-10-04 through 2027-01-17:
-- https://pe.usps.com/resources/PriceChange/Time-Limited%20OCT%202026%20Price%20Change%20-%20Notice123%20PDF%20-%20Final.pdf
-- When USPS publishes the price from 2027-01-17, add a new dated row for
-- release_postage in a new migration.
INSERT INTO "price_list" ("line", "cents", "effective_from") VALUES
	('pages', 50, '2026-12-29T19:30:00Z'),
	('minimum', 200, '2026-12-29T19:30:00Z'),
	('unbranded', 100, '2026-12-29T19:30:00Z'),
	('creation_fee', 5, '2026-12-29T19:30:00Z'),
	('attestation', 500, '2026-12-29T19:30:00Z'),
	('hold', 200, '2026-12-29T19:30:00Z'),
	('hold_further_year', 150, '2026-12-29T19:30:00Z'),
	('outbound_letter', 300, '2026-12-29T19:30:00Z'),
	('outbound_page', 20, '2026-12-29T19:30:00Z'),
	('release', 800, '2026-12-29T19:30:00Z'),
	('release_postage', 1197, '2026-12-29T19:30:00Z');
