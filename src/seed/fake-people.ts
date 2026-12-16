// Synthetic signer names and addresses (generators.md, No real personal
// data). Names are invented, with Unicode, apostrophes and hyphens; ZIP
// codes are 000xx, which USPS never assigns, and avoid unit 2's magic test
// codes 00000 and 00001.
import type { Rng } from '@/seed/create-rng';

const GIVEN = ['Ada', 'Brannoc', 'Céleste', 'Dov', 'Eilís', 'Faraji', 'Gunnhild', 'Hà', 'Ilse', 'Jun', 'Kwabena', 'Liesl', 'Marisol', 'Nnamdi', 'Oskar', 'Priyamvada'];
const FAMILY = ["O'Sullivan-Reyes", 'Abernathy', 'Ðặng', 'Fairweather', 'Kowalczyk', 'Lindqvist', 'Mbeki-Lowe', 'Nakamura', "D'Arcy", 'Quillfeather', 'Østergaard', 'Whitlock'];
const STREETS = ['Example Way', 'Fiction Lane', 'Placeholder Road', 'Sample Street', 'Imaginary Court'];
const CITIES = ['Testville', 'Mockford', 'Fabletown', 'Sampleton'];

export type FakeAddress = { readonly line1: string; readonly city: string; readonly state: string; readonly postal_code: string };

export function pickFakeName(rng: Rng): string {
  const given = rng.pick(GIVEN);
  const family = rng.pick(FAMILY);
  return rng.chance(0.2) ? `${given} ${rng.pick(GIVEN)} ${family}` : `${given} ${family}`;
}

export function pickFakeAddress(rng: Rng): FakeAddress {
  return {
    line1: `${String(rng.integer(1, 9999))} ${rng.pick(STREETS)}`,
    city: rng.pick(CITIES),
    state: 'KY',
    postal_code: `000${String(rng.integer(10, 99))}`,
  };
}
