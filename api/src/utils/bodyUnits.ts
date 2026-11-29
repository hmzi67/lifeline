const normalize = (value: string | null | undefined) => (value || '').trim().toLowerCase();

// The app stores weight in kg and height in cm, with the unit field holding the user's
// display choice ("154lbs", "5.8ft"). A unit that starts with a number is that display
// form, so the stored value is already kg/cm. Bare units ("lbs") describe the value itself.
const isDisplayForm = (unit: string | null | undefined) => /^\s*\d/.test(unit ?? '');

export const toKg = (weight: number | null | undefined, unit: string | null | undefined): number | null => {
  if (!weight || weight <= 0) return null;
  if (isDisplayForm(unit)) return weight;

  const normalizedUnit = normalize(unit);
  if (normalizedUnit === 'kg' || normalizedUnit === 'kgs' || normalizedUnit === '') return weight;
  if (normalizedUnit === 'lb' || normalizedUnit === 'lbs' || normalizedUnit === 'pound' || normalizedUnit === 'pounds') {
    return weight * 0.45359237;
  }

  return null;
};

export const toMeters = (height: number | null | undefined, unit: string | null | undefined): number | null => {
  if (!height || height <= 0) return null;
  if (isDisplayForm(unit)) return height / 100;

  const normalizedUnit = normalize(unit);
  if (normalizedUnit === 'cm' || normalizedUnit === '') return height / 100;
  if (normalizedUnit === 'm' || normalizedUnit === 'meter' || normalizedUnit === 'meters') return height;
  if (normalizedUnit === 'in' || normalizedUnit === 'inch' || normalizedUnit === 'inches') return height * 0.0254;
  if (normalizedUnit === 'ft' || normalizedUnit === 'foot' || normalizedUnit === 'feet') return height * 0.3048;

  return null;
};
