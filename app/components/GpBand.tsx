import { GP_PER_HOUR_GOAL, GP_PER_HOUR_MINIMUM, gpPerHourBand } from "@/app/lib/goals";
import { money, moneyExact } from "@/app/lib/format";

export default function GpBand({
  value,
  zeroIsMissing = true,
}: {
  value: number | null | undefined;
  zeroIsMissing?: boolean;
}) {
  const band = gpPerHourBand(value, { zeroIsMissing });
  if (band === "unavailable") {
    return <span className="gp-band unavailable" role="status">GP/hr not read</span>;
  }
  const amount = moneyExact.format(value ?? 0);
  const text = band === "low"
    ? `Low · ${amount}/hr · under ${money.format(GP_PER_HOUR_MINIMUM)}`
    : band === "caution"
      ? `Caution · ${amount}/hr · under ${money.format(GP_PER_HOUR_GOAL)} goal`
      : `Good · ${amount}/hr`;
  return <span className={`gp-band ${band}`} role="status">{text}</span>;
}
