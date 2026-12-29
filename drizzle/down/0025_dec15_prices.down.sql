-- Removes the December 15 price rows; prices fall back to any earlier rows.
DELETE FROM "price_list" WHERE "effective_from" = '2026-12-29T19:30:00Z' AND "line" IN
	('pages', 'minimum', 'unbranded', 'creation_fee', 'attestation', 'hold', 'hold_further_year',
	'outbound_letter', 'outbound_page', 'release', 'release_postage');
