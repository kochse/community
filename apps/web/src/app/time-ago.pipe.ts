import { Pipe, type PipeTransform } from "@angular/core";
import { LANG, t } from "./i18n";

const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];
const rtf = new Intl.RelativeTimeFormat(LANG, { numeric: "auto" });

@Pipe({ name: "timeAgo" })
export class TimeAgoPipe implements PipeTransform {
  transform(iso: string): string {
    const seconds = (new Date(iso).getTime() - Date.now()) / 1000;
    for (const [unit, size] of units) {
      if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
    }
    return t("time.justNow");
  }
}
