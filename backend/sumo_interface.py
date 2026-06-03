import traci
import numpy as np
import threading
import time
from typing import Dict, List, Callable, Optional, Tuple
from dataclasses import dataclass, field
from collections import defaultdict, deque


@dataclass
class TrafficLightData:
    tl_id: str
    current_phase: int
    state: str
    remaining_time: float
    controlled_links: List[Tuple[str, str]] = field(default_factory=list)
    x: float = 0.0
    y: float = 0.0
    lon: float = 0.0
    lat: float = 0.0


@dataclass
class IntersectionFlowData:
    tl_id: str
    approach_volumes: Dict[str, float] = field(default_factory=dict)
    waiting_vehicles: Dict[str, int] = field(default_factory=dict)
    queue_lengths: Dict[str, float] = field(default_factory=dict)
    avg_delays: Dict[str, float] = field(default_factory=dict)
    total_volume: float = 0.0


@dataclass
class SignalOptimizationResult:
    tl_id: str
    original_cycle: float
    optimized_cycle: float
    original_phase_durations: Dict[str, float]
    optimized_phase_durations: Dict[str, float]
    estimated_delay_reduction: float
    estimated_queue_reduction: float
    level_of_service: str
    recommendations: List[str]


class TrafficSignalOptimizer:
    @staticmethod
    def webster_method(flow_data: IntersectionFlowData, saturation_flow: float = 1800.0) -> SignalOptimizationResult:
        volumes = list(flow_data.approach_volumes.values())
        if not volumes:
            return None
        
        total_volume = sum(volumes)
        num_phases = max(len(volumes), 2)
        
        y_values = [v / saturation_flow for v in volumes]
        Y = sum(y_values)
        
        if Y >= 0.9:
            los = 'F'
            recommendations = ['交叉口严重过饱和，建议增加车道或分流']
        elif Y >= 0.8:
            los = 'E'
            recommendations = ['交叉口接近饱和，建议优化配时']
        elif Y >= 0.7:
            los = 'D'
            recommendations = ['交通量较大，注意监控']
        elif Y >= 0.5:
            los = 'C'
            recommendations = ['运行良好，可适当优化']
        elif Y >= 0.3:
            los = 'B'
            recommendations = ['运行良好']
        else:
            los = 'A'
            recommendations = ['运行优秀']
        
        L = 2.0 * num_phases
        cycle_length = (1.5 * L + 5) / (1 - Y) if Y < 1 else 120
        cycle_length = max(40, min(120, cycle_length))
        
        effective_green = cycle_length - L
        phase_durations = {}
        original_durations = {}
        
        for i, (approach, volume) in enumerate(flow_data.approach_volumes.items()):
            green_time = (y_values[i] / Y) * effective_green if Y > 0 else effective_green / num_phases
            phase_durations[approach] = max(10, green_time)
            original_durations[approach] = cycle_length / num_phases
        
        total_green = sum(phase_durations.values())
        scale_factor = effective_green / total_green if total_green > 0 else 1
        for approach in phase_durations:
            phase_durations[approach] *= scale_factor
        
        avg_delay_before = 0.5 * cycle_length * (1 - 1 / num_phases) / (1 - min(Y, 0.95))
        avg_delay_after = 0.5 * cycle_length * (1 - sum((d / cycle_length) ** 2 for d in phase_durations.values())) / (1 - min(Y, 0.95))
        delay_reduction = max(0, (avg_delay_before - avg_delay_after) / max(avg_delay_before, 0.01) * 100)
        
        if los in ['D', 'E', 'F']:
            recommendations.append(f'建议增加周期时长至 {cycle_length:.0f} 秒')
        
        queue_reduction = 15.0 if los in ['D', 'E', 'F'] else 5.0
        
        return SignalOptimizationResult(
            tl_id=flow_data.tl_id,
            original_cycle=cycle_length,
            optimized_cycle=cycle_length,
            original_phase_durations=original_durations,
            optimized_phase_durations=phase_durations,
            estimated_delay_reduction=delay_reduction,
            estimated_queue_reduction=queue_reduction,
            level_of_service=los,
            recommendations=recommendations
        )
    
    @staticmethod
    def hcm_method(flow_data: IntersectionFlowData) -> SignalOptimizationResult:
        return TrafficSignalOptimizer.webster_method(flow_data, saturation_flow=1900.0)
    
    @staticmethod
    def adaptive_method(flow_data: IntersectionFlowData, historical_data: List[IntersectionFlowData]) -> SignalOptimizationResult:
        if not historical_data:
            return TrafficSignalOptimizer.webster_method(flow_data)
        
        avg_volume = defaultdict(float)
        for hist in historical_data[-10:]:
            for approach, vol in hist.approach_volumes.items():
                avg_volume[approach] += vol / len(historical_data[-10:])
        
        combined_data = IntersectionFlowData(tl_id=flow_data.tl_id)
        for approach in set(list(flow_data.approach_volumes.keys()) + list(avg_volume.keys())):
            current = flow_data.approach_volumes.get(approach, 0)
            hist_avg = avg_volume.get(approach, 0)
            combined_data.approach_volumes[approach] = 0.6 * current + 0.4 * hist_avg
        
        result = TrafficSignalOptimizer.webster_method(combined_data)
        if result:
            result.recommendations.append('已结合历史流量数据进行预测优化')
        return result


class SumoInterface:
    def __init__(self, sumocfg_path: str, step_length: float = 0.1):
        self.sumocfg_path = sumocfg_path
        self.step_length = step_length
        self.is_running = False
        self.vehicles: Dict = {}
        self.vehicle_positions: Dict = {}
        self.vehicle_speeds: Dict = {}
        self.callbacks: List[Callable] = []
        self.simulation_thread: Optional[threading.Thread] = None
        self.current_time = 0
        
        self.traffic_lights: Dict[str, TrafficLightData] = {}
        self.intersection_flows: Dict[str, IntersectionFlowData] = {}
        self.historical_flow_data: Dict[str, deque] = defaultdict(lambda: deque(maxlen=60))
        self.optimization_results: Dict[str, SignalOptimizationResult] = {}
        self.applied_optimizations: Dict[str, Dict] = {}
        
        self.vehicle_wait_times: Dict[str, Dict[str, float]] = defaultdict(lambda: defaultdict(float))
        self.vehicle_entry_times: Dict[str, Dict[str, float]] = defaultdict(dict)
        
        self.optimizer = TrafficSignalOptimizer()
        self.optimization_interval = 30.0
        self.last_optimization_time = 0

    def start(self):
        if self.is_running:
            return
        traci.start(["sumo", "-c", self.sumocfg_path, "--step-length", str(self.step_length)])
        self._init_traffic_lights()
        self.is_running = True
        self.simulation_thread = threading.Thread(target=self._run_simulation, daemon=True)
        self.simulation_thread.start()

    def _init_traffic_lights(self):
        tl_ids = traci.trafficlight.getIDList()
        for tl_id in tl_ids:
            try:
                links = traci.trafficlight.getControlledLinks(tl_id)
                controlled_links = []
                for link in links:
                    if link:
                        incoming = link[0][0]
                        outgoing = link[0][1]
                        controlled_links.append((incoming, outgoing))
                
                x, y = 0, 0
                try:
                    first_lane = links[0][0][0] if links else ""
                    if first_lane:
                        x, y = traci.lane.getPosition(first_lane, 0)
                except:
                    pass
                
                lon, lat = traci.simulation.convertGeo(x, y)
                
                self.traffic_lights[tl_id] = TrafficLightData(
                    tl_id=tl_id,
                    current_phase=traci.trafficlight.getPhase(tl_id),
                    state=traci.trafficlight.getRedYellowGreenState(tl_id),
                    remaining_time=traci.trafficlight.getNextSwitch(tl_id) - self.current_time,
                    controlled_links=controlled_links,
                    x=x,
                    y=y,
                    lon=lon,
                    lat=lat
                )
                
                self.intersection_flows[tl_id] = IntersectionFlowData(tl_id=tl_id)
            except Exception as e:
                print(f"Error initializing traffic light {tl_id}: {e}")

    def _run_simulation(self):
        while self.is_running and traci.simulation.getMinExpectedNumber() > 0:
            try:
                traci.simulationStep()
                self.current_time = traci.simulation.getTime()
                self._update_vehicle_data()
                self._update_traffic_light_data()
                self._update_flow_data()
                
                if self.current_time - self.last_optimization_time >= self.optimization_interval:
                    self._run_optimization()
                    self.last_optimization_time = self.current_time
                
                self._notify_callbacks()
                time.sleep(self.step_length * 0.5)
            except Exception as e:
                print(f"Simulation error: {e}")
                break
        self.is_running = False
        traci.close()

    def _update_vehicle_data(self):
        vehicle_ids = traci.vehicle.getIDList()
        self.vehicle_positions = {}
        self.vehicle_speeds = {}
        
        for vid in vehicle_ids:
            x, y = traci.vehicle.getPosition(vid)
            lon, lat = traci.simulation.convertGeo(x, y)
            speed = traci.vehicle.getSpeed(vid)
            angle = traci.vehicle.getAngle(vid)
            edge_id = traci.vehicle.getRoadID(vid)
            vehicle_type = traci.vehicle.getTypeID(vid)
            
            self.vehicle_positions[vid] = {
                'id': vid,
                'lon': lon,
                'lat': lat,
                'x': x,
                'y': y,
                'speed': speed,
                'angle': angle,
                'edge_id': edge_id,
                'type': vehicle_type
            }
            self.vehicle_speeds[vid] = speed

    def _update_traffic_light_data(self):
        for tl_id, tl_data in self.traffic_lights.items():
            try:
                tl_data.current_phase = traci.trafficlight.getPhase(tl_id)
                tl_data.state = traci.trafficlight.getRedYellowGreenState(tl_id)
                tl_data.remaining_time = traci.trafficlight.getNextSwitch(tl_id) - self.current_time
            except:
                pass

    def _update_flow_data(self):
        for tl_id, flow_data in self.intersection_flows.items():
            tl = self.traffic_lights.get(tl_id)
            if not tl:
                continue
            
            approach_volumes = defaultdict(float)
            waiting_vehicles = defaultdict(int)
            queue_lengths = defaultdict(float)
            avg_delays = defaultdict(float)
            
            for incoming, outgoing in tl.controlled_links:
                edge_id = incoming.rsplit('_', 1)[0] if '_' in incoming else incoming
                
                try:
                    edge_vehicles = traci.edge.getLastStepVehicleIDs(edge_id)
                    approach_volumes[incoming] = len(edge_vehicles)
                    
                    waiting = 0
                    queue = 0.0
                    for vid in edge_vehicles:
                        speed = traci.vehicle.getSpeed(vid)
                        if speed < 0.1:
                            waiting += 1
                            pos = traci.vehicle.getLanePosition(vid)
                            queue = max(queue, traci.lane.getLength(incoming) - pos)
                    
                    waiting_vehicles[incoming] = waiting
                    queue_lengths[incoming] = queue
                    
                    if waiting > 0:
                        avg_delays[incoming] = waiting * 2.5
                    
                except:
                    pass
            
            flow_data.approach_volumes = dict(approach_volumes)
            flow_data.waiting_vehicles = dict(waiting_vehicles)
            flow_data.queue_lengths = dict(queue_lengths)
            flow_data.avg_delays = dict(avg_delays)
            flow_data.total_volume = sum(approach_volumes.values())
            
            self.historical_flow_data[tl_id].append(flow_data)

    def _run_optimization(self):
        for tl_id, flow_data in self.intersection_flows.items():
            if flow_data.total_volume > 0:
                try:
                    hist_data = list(self.historical_flow_data.get(tl_id, []))
                    result = self.optimizer.adaptive_method(flow_data, hist_data)
                    if result:
                        self.optimization_results[tl_id] = result
                except Exception as e:
                    print(f"Optimization error for {tl_id}: {e}")

    def apply_optimization(self, tl_id: str) -> bool:
        result = self.optimization_results.get(tl_id)
        if not result:
            return False
        
        try:
            program = traci.trafficlight.getCompleteRedYellowGreenDefinition(tl_id)
            if not program:
                return False
            
            logic = program[0]
            new_phases = []
            
            for i, phase in enumerate(logic.phases):
                if i < len(result.optimized_phase_durations):
                    approach = list(result.optimized_phase_durations.keys())[i]
                    duration = int(result.optimized_phase_durations[approach])
                    new_phases.append(traci.trafficlight.Phase(duration, phase.state))
                else:
                    new_phases.append(phase)
            
            new_logic = traci.trafficlight.Logic(
                logic.programID,
                logic.type,
                logic.currentPhaseIndex,
                new_phases
            )
            
            traci.trafficlight.setCompleteRedYellowGreenDefinition(tl_id, new_logic)
            traci.trafficlight.setProgram(tl_id, logic.programID)
            
            self.applied_optimizations[tl_id] = {
                'applied_at': self.current_time,
                'cycle_length': result.optimized_cycle,
                'phase_durations': result.optimized_phase_durations
            }
            
            return True
        except Exception as e:
            print(f"Error applying optimization to {tl_id}: {e}")
            return False

    def apply_all_optimizations(self) -> Dict[str, bool]:
        results = {}
        for tl_id in self.optimization_results:
            results[tl_id] = self.apply_optimization(tl_id)
        return results

    def reset_traffic_lights(self) -> bool:
        try:
            for tl_id in self.traffic_lights:
                traci.trafficlight.setProgram(tl_id, '0')
            self.applied_optimizations.clear()
            return True
        except Exception as e:
            print(f"Error resetting traffic lights: {e}")
            return False

    def get_traffic_lights(self) -> Dict[str, Dict]:
        result = {}
        for tl_id, data in self.traffic_lights.items():
            result[tl_id] = {
                'id': tl_id,
                'phase': data.current_phase,
                'state': data.state,
                'remaining_time': data.remaining_time,
                'x': data.x,
                'y': data.y,
                'lon': data.lon,
                'lat': data.lat,
                'color': self._get_state_color(data.state)
            }
        return result

    def _get_state_color(self, state: str) -> str:
        if 'G' in state or 'g' in state:
            return 'green'
        elif 'Y' in state or 'y' in state:
            return 'yellow'
        else:
            return 'red'

    def get_intersection_flows(self) -> Dict[str, Dict]:
        result = {}
        for tl_id, data in self.intersection_flows.items():
            result[tl_id] = {
                'tl_id': tl_id,
                'approach_volumes': data.approach_volumes,
                'waiting_vehicles': data.waiting_vehicles,
                'queue_lengths': data.queue_lengths,
                'avg_delays': data.avg_delays,
                'total_volume': data.total_volume
            }
        return result

    def get_optimization_results(self) -> Dict[str, Dict]:
        result = {}
        for tl_id, data in self.optimization_results.items():
            result[tl_id] = {
                'tl_id': tl_id,
                'original_cycle': data.original_cycle,
                'optimized_cycle': data.optimized_cycle,
                'original_phase_durations': data.original_phase_durations,
                'optimized_phase_durations': data.optimized_phase_durations,
                'estimated_delay_reduction': data.estimated_delay_reduction,
                'estimated_queue_reduction': data.estimated_queue_reduction,
                'level_of_service': data.level_of_service,
                'recommendations': data.recommendations,
                'is_applied': tl_id in self.applied_optimizations
            }
        return result

    def get_vehicle_positions(self) -> Dict:
        return self.vehicle_positions

    def get_edge_traffic_density(self) -> Dict[str, Dict]:
        edge_data = {}
        edges = traci.edge.getIDList()
        
        for edge_id in edges:
            vehicle_count = traci.edge.getLastStepVehicleNumber(edge_id)
            mean_speed = traci.edge.getLastStepMeanSpeed(edge_id)
            travel_time = traci.edge.getTraveltime(edge_id)
            length = traci.lane.getLength(f"{edge_id}_0") if f"{edge_id}_0" in traci.lane.getIDList() else 100
            
            edge_data[edge_id] = {
                'vehicle_count': vehicle_count,
                'mean_speed': mean_speed,
                'travel_time': travel_time,
                'density': vehicle_count / (length / 1000) if length > 0 else 0,
                'congestion_level': self._calculate_congestion(mean_speed, edge_id)
            }
        
        return edge_data

    def _calculate_congestion(self, mean_speed: float, edge_id: str) -> float:
        try:
            max_speed = traci.lane.getMaxSpeed(f"{edge_id}_0")
            if max_speed > 0:
                return max(0, min(1, 1 - (mean_speed / max_speed)))
        except:
            pass
        return 0

    def register_callback(self, callback: Callable):
        self.callbacks.append(callback)

    def _notify_callbacks(self):
        data = {
            'time': self.current_time,
            'vehicles': list(self.vehicle_positions.values()),
            'total_vehicles': len(self.vehicle_positions),
            'traffic_lights': self.get_traffic_lights(),
            'intersection_flows': self.get_intersection_flows(),
            'optimization_results': self.get_optimization_results()
        }
        for callback in self.callbacks:
            callback(data)

    def stop(self):
        self.is_running = False
        if self.simulation_thread:
            self.simulation_thread.join(timeout=2)

    def get_simulation_time(self) -> float:
        return self.current_time
