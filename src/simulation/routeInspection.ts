import { resolveStop, getResolvedRoute } from "./stopPosition";
import { buildOperationRoute } from "./pathfinding";
import type { MapState } from "./model";

/**
 * 経路と列車運行の成立検査。地図生成スクリプトとテストが使う診断で、ゲーム本体は呼ばない。
 * 経路探索と停車区間を参照するため、YAMLカタログへの依存が入る。
 * vite.config.ts が取り込む inspection.ts からは分けておく（あちらはYAML非依存を保つ）。
 */
export interface OperationRouteInspectionResult {
  valid: boolean;
  summary: {
    totalDistanceM: number;
    legCount: number;
    tangentValid: boolean;
  } | null;
  errors: Array<{ code: string; message: string; field?: string }>;
  warnings: Array<{ code: string; message: string }>;
}

export function inspectOperationRoute(
  state: MapState,
  params: {
    serviceSystemId: string;
    stops: Array<{ stationId: string; trackId: string }>;
  }
): OperationRouteInspectionResult {
  const errors: Array<{ code: string; message: string; field?: string }> = [];
  const warnings: Array<{ code: string; message: string }> = [];

  const system = state.serviceSystems?.[params.serviceSystemId];
  if (!system) {
    errors.push({ code: "ERR_SERVICE_SYSTEM_NOT_FOUND", message: `指定された運行系統 (${params.serviceSystemId}) が存在しません。` });
    return { valid: false, summary: null, errors, warnings };
  }

  if (!params.stops || params.stops.length < 2) {
    errors.push({ code: "ERR_INVALID_STOPS", message: "運行経路には2つ以上の停車駅を指定してください。" });
    return { valid: false, summary: null, errors, warnings };
  }

  try {
    const route = buildOperationRoute(state, {
      name: "Inspect Route",
      stops: params.stops,
    });

    for (const stop of route.stops) {
      if (stop.commercialType === "pass") {
        const station = state.stations.find((s: any) => s.id === resolveStop(state, stop).stationId);
        warnings.push({ code: "WARN_PASS_STATION_NO_STOP", message: `${station?.name || resolveStop(state, stop).stationId}は通過指定されています。` });
      }
    }

    return {
      valid: true,
      summary: {
        totalDistanceM: route.totalDistanceM ?? route.lengthM ?? 0,
        legCount: route.legs.length,
        tangentValid: true,
      },
      errors: [],
      warnings,
    };
  } catch (err: any) {
    errors.push({
      code: "ERR_NO_VALID_PATH",
      message: err instanceof Error ? err.message : "経路作成事前検証に失敗しました",
    });
    return { valid: false, summary: null, errors, warnings };
  }
}

export interface TrainRunInspectionResult {
  valid: boolean;
  eligibility: {
    formationPlaced: boolean;
    stationMatched: boolean;
    trackMatched: boolean;
    orientationMatched: boolean;
    notReserved: boolean;
  };
  errors: Array<{ code: string; message: string }>;
}

export function inspectTrainRun(
  state: MapState,
  params: {
    routeId: string;
    formationId: string;
    scheduledDepartureTimeMs?: number;
  }
): TrainRunInspectionResult {
  const errors: Array<{ code: string; message: string }> = [];
  const eligibility = {
    formationPlaced: false,
    stationMatched: false,
    trackMatched: false,
    orientationMatched: false,
    notReserved: false,
  };

  const route = getResolvedRoute(state, params.routeId);
  if (!route) {
    errors.push({ code: "ERR_ROUTE_NOT_FOUND", message: `指定された運行経路 (${params.routeId}) が存在しません。` });
    return { valid: false, eligibility, errors };
  }

  const formation = state.fleet?.formations?.find((f: any) => f.id === params.formationId);
  if (!formation) {
    errors.push({ code: "ERR_FORMATION_NOT_FOUND", message: `指定された編成 (${params.formationId}) が存在しません。` });
    return { valid: false, eligibility, errors };
  }

  const placement = state.vehiclePlacements?.find((p: any) => p.formationId === params.formationId);
  if (!placement) {
    errors.push({ code: "ERR_FORMATION_NOT_PLACED", message: "編成が駅に配置されていません。" });
  } else {
    eligibility.formationPlaced = true;

    const startStop = route.stops?.[0];
    const startStationId = startStop?.stationId;
    const startTrackId = startStop?.trackId || route.legs?.[0]?.tracks?.[0]?.trackId;

    if (placement.stationId === startStationId) {
      eligibility.stationMatched = true;
    } else {
      errors.push({ code: "ERR_PLACEMENT_STATION_MISMATCH", message: `配置駅 (${placement.stationId}) が経路始発駅 (${startStationId}) と一致しません。` });
    }

    if (placement.trackId === startTrackId) {
      eligibility.trackMatched = true;
    } else {
      errors.push({ code: "ERR_PLACEMENT_TRACK_MISMATCH", message: `配置線路 (${placement.trackId}) が経路始発線路 (${startTrackId}) と一致しません。` });
    }

    const firstLeg = route.legs?.[0];
    if (firstLeg && firstLeg.tracks && firstLeg.tracks.length > 0) {
      const initialDir = firstLeg.tracks[0].direction;
      if (placement.orientation === initialDir) {
        eligibility.orientationMatched = true;
      } else {
        errors.push({ code: "ERR_PLACEMENT_ORIENTATION_MISMATCH", message: `編成の配置向き (${placement.orientation}) が経路始発進行方向 (${initialDir}) と逆向きです。` });
      }
    }
  }

  const isReserved = Object.values(state.operationExecutions || {}).some(
    (run) => run.formationId === params.formationId && (run.status === "reserved" || run.status === "operating")
  );

  if (!isReserved) {
    eligibility.notReserved = true;
  } else {
    errors.push({ code: "ERR_FORMATION_ALREADY_RESERVED", message: "対象編成は既に他の運行に割り当てられています。" });
  }

  const valid = eligibility.formationPlaced && eligibility.stationMatched && eligibility.trackMatched && eligibility.orientationMatched && eligibility.notReserved;
  return { valid, eligibility, errors };
}
