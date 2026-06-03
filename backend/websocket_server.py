import asyncio
import websockets
import json
import threading
import traci
from typing import Set, Dict
from sumo_interface import SumoInterface


class WebSocketServer:
    def __init__(self, host: str = "localhost", port: int = 8765):
        self.host = host
        self.port = port
        self.clients: Set[websockets.WebSocketServerProtocol] = set()
        self.sumo_interface: SumoInterface = None
        self.is_running = False
        self.server = None

    def set_sumo_interface(self, sumo_interface: SumoInterface):
        self.sumo_interface = sumo_interface
        self.sumo_interface.register_callback(self._on_simulation_update)

    async def _register_client(self, websocket: websockets.WebSocketServerProtocol):
        self.clients.add(websocket)
        print(f"Client connected. Total clients: {len(self.clients)}")
        try:
            await websocket.wait_closed()
        finally:
            self.clients.remove(websocket)
            print(f"Client disconnected. Total clients: {len(self.clients)}")

    async def _handle_client(self, websocket: websockets.WebSocketServerProtocol):
        await self._register_client(websocket)
        
        async for message in websocket:
            try:
                data = json.loads(message)
                await self._handle_message(websocket, data)
            except json.JSONDecodeError:
                pass

    async def _handle_message(self, websocket, data: Dict):
        msg_type = data.get('type')
        
        if msg_type == 'request_state':
            await self._send_state(websocket)
        elif msg_type == 'request_heatmap':
            await self._send_heatmap(websocket)
        elif msg_type == 'apply_optimization':
            await self._handle_apply_optimization(websocket, data)
        elif msg_type == 'apply_all_optimizations':
            await self._handle_apply_all_optimizations(websocket)
        elif msg_type == 'reset_traffic_lights':
            await self._handle_reset_traffic_lights(websocket)
        elif msg_type == 'request_traffic_lights':
            await self._send_traffic_lights(websocket)
        elif msg_type == 'request_optimization_results':
            await self._send_optimization_results(websocket)

    def _on_simulation_update(self, data: Dict):
        if self.is_running and self.clients:
            asyncio.run_coroutine_threadsafe(
                self._broadcast(json.dumps({
                    'type': 'vehicle_update',
                    'data': data
                })),
                asyncio.get_event_loop()
            )
            
            if 'traffic_lights' in data:
                asyncio.run_coroutine_threadsafe(
                    self._broadcast(json.dumps({
                        'type': 'traffic_light_update',
                        'data': {
                            'traffic_lights': data['traffic_lights'],
                            'intersection_flows': data.get('intersection_flows', {}),
                            'optimization_results': data.get('optimization_results', {})
                        }
                    })),
                    asyncio.get_event_loop()
                )

    async def _broadcast(self, message: str):
        if self.clients:
            await asyncio.gather(
                *[client.send(message) for client in self.clients],
                return_exceptions=True
            )

    async def _send_state(self, websocket):
        if self.sumo_interface:
            data = {
                'type': 'initial_state',
                'data': {
                    'vehicles': list(self.sumo_interface.get_vehicle_positions().values()),
                    'time': self.sumo_interface.get_simulation_time(),
                    'traffic_lights': self.sumo_interface.get_traffic_lights(),
                    'intersection_flows': self.sumo_interface.get_intersection_flows(),
                    'optimization_results': self.sumo_interface.get_optimization_results()
                }
            }
            await websocket.send(json.dumps(data))

    async def _send_heatmap(self, websocket):
        if self.sumo_interface:
            edge_data = self.sumo_interface.get_edge_traffic_density()
            heatmap_data = []
            
            for edge_id, data in edge_data.items():
                try:
                    lane_id = f"{edge_id}_0"
                    if lane_id in traci.lane.getIDList():
                        x, y = traci.lane.getPosition(lane_id, 50)
                        lon, lat = traci.simulation.convertGeo(x, y)
                        heatmap_data.append({
                            'edge_id': edge_id,
                            'lon': lon,
                            'lat': lat,
                            'density': data['density'],
                            'congestion_level': data['congestion_level'],
                            'vehicle_count': data['vehicle_count']
                        })
                except:
                    continue
            
            await websocket.send(json.dumps({
                'type': 'heatmap_update',
                'data': heatmap_data
            }))

    async def _send_traffic_lights(self, websocket):
        if self.sumo_interface:
            data = {
                'type': 'traffic_light_state',
                'data': {
                    'traffic_lights': self.sumo_interface.get_traffic_lights(),
                    'intersection_flows': self.sumo_interface.get_intersection_flows()
                }
            }
            await websocket.send(json.dumps(data))

    async def _send_optimization_results(self, websocket):
        if self.sumo_interface:
            data = {
                'type': 'optimization_results',
                'data': self.sumo_interface.get_optimization_results()
            }
            await websocket.send(json.dumps(data))

    async def _handle_apply_optimization(self, websocket, data: Dict):
        if not self.sumo_interface:
            return
        
        tl_id = data.get('tl_id')
        success = self.sumo_interface.apply_optimization(tl_id)
        
        response = {
            'type': 'optimization_applied',
            'data': {
                'tl_id': tl_id,
                'success': success
            }
        }
        await websocket.send(json.dumps(response))

    async def _handle_apply_all_optimizations(self, websocket):
        if not self.sumo_interface:
            return
        
        results = self.sumo_interface.apply_all_optimizations()
        success_count = sum(1 for v in results.values() if v)
        
        response = {
            'type': 'all_optimizations_applied',
            'data': {
                'results': results,
                'success_count': success_count,
                'total_count': len(results)
            }
        }
        await websocket.send(json.dumps(response))

    async def _handle_reset_traffic_lights(self, websocket):
        if not self.sumo_interface:
            return
        
        success = self.sumo_interface.reset_traffic_lights()
        
        response = {
            'type': 'traffic_lights_reset',
            'data': {
                'success': success
            }
        }
        await websocket.send(json.dumps(response))

    async def start(self):
        self.is_running = True
        self.server = await websockets.serve(self._handle_client, self.host, self.port)
        print(f"WebSocket server started on ws://{self.host}:{self.port}")
        await self.server.wait_closed()

    async def stop(self):
        self.is_running = False
        if self.server:
            self.server.close()
            await self.server.wait_closed()


def run_server(ws_server: WebSocketServer):
    asyncio.run(ws_server.start())
