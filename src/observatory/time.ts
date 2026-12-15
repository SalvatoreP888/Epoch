export const SIM_YEARS_PER_SECOND = 0.25;

const etaDecimalFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});
const etaWholeFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

export function eta(years: number) {
  if (years < 1 / 12) return `${Math.max(0, Math.ceil(years * 365.25))} d`;
  if (years < 1) return `${Math.ceil(years * 12)} mo`;
  const formatted = (years < 10 ? etaDecimalFormatter : etaWholeFormatter).format(
    years,
  );
  return `${formatted} yr`;
}

export function playbackEta(years: number, multiplier: number) {
  const seconds = years / (SIM_YEARS_PER_SECOND * multiplier);
  const number = (value: number) =>
    (value < 10 ? etaDecimalFormatter : etaWholeFormatter).format(value);
  if (seconds < 1) return "<1 sec";
  if (seconds < 60) return `~${Math.ceil(seconds)} sec`;
  if (seconds < 3600) return `~${number(seconds / 60)} min`;
  if (seconds < 86400) return `~${number(seconds / 3600)} hr`;
  return `~${number(seconds / 86400)} days`;
}
