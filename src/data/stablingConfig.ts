import { parse } from "yaml";
import raw from "../../data/track/stabling.yaml?raw";

/** 留置の必要線路間隔。暫定のゲーム設定で、車両幅・建築限界の規格値ではない。 */
interface StablingConfig { formatVersion: number; minimumTrackCenterSeparationM: number }
export const stablingConfig = parse(raw) as StablingConfig;
if (stablingConfig.formatVersion !== 1 || !Number.isFinite(stablingConfig.minimumTrackCenterSeparationM) || stablingConfig.minimumTrackCenterSeparationM <= 0) throw new Error("留置の必要線路間隔の設定が不正");
