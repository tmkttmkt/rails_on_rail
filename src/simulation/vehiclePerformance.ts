import { vehicleCatalog,type VehiclePerformance } from "../data/vehicleCatalog";
import type { FleetState,Formation } from "./fleet";

/** Nominal whole-consist profile; mixed/unprofiled stock keeps legacy motion. */
export function getFormationPerformance(fleet:FleetState,formation:Formation):VehiclePerformance|undefined {
  if(!formation.vehicles.length)return undefined;
  const profiles=formation.vehicles.map(v=>{
    const unit=fleet.vehicleUnits.find(u=>u.id===v.vehicleId);
    const cls=fleet.operatorClasses.find(c=>c.id===unit?.operatorClassId);
    return cls?vehicleCatalog.getVehicleDesign(cls.baseVehicleDesignId).performance:undefined;
  });
  if(profiles.some(p=>!p))return undefined;
  const min=(key:keyof VehiclePerformance)=>Math.min(...profiles.map(p=>p![key]));
  return {maximumSpeedKmh:min("maximumSpeedKmh"),accelerationKmhPerSecond:min("accelerationKmhPerSecond"),serviceDecelerationKmhPerSecond:min("serviceDecelerationKmhPerSecond"),emergencyDecelerationKmhPerSecond:min("emergencyDecelerationKmhPerSecond")};
}

/** Event-based accelerate/cruise/brake integration, ending at the next stop. */
export function advancePerformance(currentKph:number,distanceM:number,seconds:number,requestedKph:number,p:VehiclePerformance):{distanceM:number;speedKph:number} {
  const a=p.accelerationKmhPerSecond/3.6,b=p.serviceDecelerationKmhPerSecond/3.6,cap=Math.min(requestedKph,p.maximumSpeedKmh)/3.6;
  let v=Math.min(currentKph/3.6,cap),remaining=distanceM,left=seconds;
  for(let i=0;i<16&&left>1e-9&&remaining>1e-7;i++){
    const braking=v*v/(2*b);
    let acceleration:number,eventSeconds:number;
    if(braking>=remaining-1e-7&&v>1e-7){acceleration=-b;eventSeconds=v/b;}
    else if(v<cap-1e-8){
      const peak=Math.min(cap,Math.sqrt((2*a*b*remaining+b*v*v)/(a+b)));
      acceleration=a;eventSeconds=(peak-v)/a;
    }else {acceleration=0;eventSeconds=Math.max(0,(remaining-braking)/v);}
    if(eventSeconds<1e-9){if(remaining<1e-6){remaining=0;v=0;}break;}
    const dt=Math.min(left,eventSeconds);
    const moved=Math.min(remaining,Math.max(0,v*dt+acceleration*dt*dt/2));
    remaining-=moved;v=Math.max(0,v+acceleration*dt);left-=dt;
  }
  if(remaining<1e-6){remaining=0;v=0;}
  return {distanceM:distanceM-remaining,speedKph:v*3.6};
}
