import { parse } from "yaml";
import raw from "../../data/yard/facility-trial.yaml?raw";

/** 側線の保守車往復試験の設定。実車の性能値ではなく、操作試験のための値である。 */
interface FacilityTrialConfig {
  formatVersion: number;
  minimumRangeM: number;
  platformClearanceM: number;
  mainlineClearanceM: number;
  maximumPathM: number;
  speedKph: number;
  vehicleDesignId: string;
}
export const facilityTrialConfig = parse(raw) as FacilityTrialConfig;
if (facilityTrialConfig.formatVersion !== 1
  || [facilityTrialConfig.minimumRangeM, facilityTrialConfig.platformClearanceM, facilityTrialConfig.mainlineClearanceM, facilityTrialConfig.maximumPathM, facilityTrialConfig.speedKph].some((value) => !Number.isFinite(value) || value <= 0)
  || typeof facilityTrialConfig.vehicleDesignId !== "string" || !facilityTrialConfig.vehicleDesignId.trim()) throw new Error("側線試験設定が不正");
