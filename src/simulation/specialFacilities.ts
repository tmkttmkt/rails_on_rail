import { SPECIAL_FACILITY_KINDS, type MapState, type SpecialFacility } from "./model";

export type SpecialFacilityInput = Omit<SpecialFacility, "id">;
export type SpecialFacilityCommand =
  | { type: "specialFacility.create"; facility: SpecialFacilityInput }
  | { type: "specialFacility.update"; facilityId: string; facility: SpecialFacilityInput }
  | { type: "specialFacility.delete"; facilityId: string };

function checkFacility(state: MapState, facility: SpecialFacilityInput): void {
  if (!facility || typeof facility.name !== "string" || !facility.name.trim() || facility.name.trim().length > 60) throw new Error("特殊施設名は1〜60文字です");
  if (!SPECIAL_FACILITY_KINDS.includes(facility.kind)) throw new Error("特殊施設の種類が不正です");
  if (!facility.position || !Number.isFinite(facility.position.x) || !Number.isFinite(facility.position.y)) throw new Error("特殊施設の位置が不正です");
  if (facility.complexId !== undefined && !state.stationComplexes.some((g) => g.id === facility.complexId)) throw new Error("所属する駅グループがありません");
}

function normalize(facility: SpecialFacilityInput): SpecialFacilityInput {
  return { name: facility.name.trim(), kind: facility.kind, position: { ...facility.position }, ...(facility.complexId !== undefined ? { complexId: facility.complexId } : {}) };
}

export function executeSpecialFacilityCommand(state: MapState, command: SpecialFacilityCommand): string {
  if (command.type === "specialFacility.create") {
    checkFacility(state, command.facility);
    state.specialFacilities.push({ id: `special-facility-${state.nextSpecialFacilityId++}`, ...normalize(command.facility) });
    return "特殊施設を配置しました";
  }
  const index = state.specialFacilities.findIndex((f) => f.id === command.facilityId);
  if (index < 0) throw new Error("特殊施設がありません");
  if (command.type === "specialFacility.delete") {
    state.specialFacilities.splice(index, 1);
    return "特殊施設を撤去しました（線路は保持）";
  }
  checkFacility(state, command.facility);
  state.specialFacilities[index] = { id: command.facilityId, ...normalize(command.facility) };
  return "特殊施設を更新しました";
}

export function validateSpecialFacilities(state: MapState): void {
  if (!Array.isArray(state.specialFacilities) || !Number.isSafeInteger(state.nextSpecialFacilityId) || state.nextSpecialFacilityId < 1) throw new Error("特殊施設一覧が不正です");
  const ids = new Set<string>();
  for (const facility of state.specialFacilities) {
    checkFacility(state, facility);
    if (typeof facility.id !== "string" || !facility.id || ids.has(facility.id)) throw new Error("特殊施設IDが不正または重複しています");
    ids.add(facility.id);
  }
  if (ids.has(`special-facility-${state.nextSpecialFacilityId}`)) throw new Error("特殊施設の次IDが使用済みです");
}
