import sys
import os
import threading
import argparse
from sumo_interface import SumoInterface
from websocket_server import WebSocketServer, run_server


def main():
    parser = argparse.ArgumentParser(description='SUMO Traffic Flow Visualization Backend')
    parser.add_argument('--sumocfg', type=str, default='../sumo/simple_net.sumocfg',
                        help='Path to SUMO configuration file')
    parser.add_argument('--step-length', type=float, default=0.1,
                        help='Simulation step length in seconds')
    parser.add_argument('--ws-host', type=str, default='localhost',
                        help='WebSocket server host')
    parser.add_argument('--ws-port', type=int, default=8765,
                        help='WebSocket server port')
    
    args = parser.parse_args()
    
    sumocfg_path = os.path.abspath(args.sumocfg)
    
    if not os.path.exists(sumocfg_path):
        print(f"Error: SUMO config file not found: {sumocfg_path}")
        sys.exit(1)
    
    print("Starting SUMO Traffic Visualization Backend...")
    print(f"SUMO config: {sumocfg_path}")
    
    sumo_interface = SumoInterface(sumocfg_path, args.step_length)
    ws_server = WebSocketServer(args.ws_host, args.ws_port)
    ws_server.set_sumo_interface(sumo_interface)
    
    ws_thread = threading.Thread(target=run_server, args=(ws_server,), daemon=True)
    ws_thread.start()
    
    try:
        sumo_interface.start()
        print("SUMO simulation started. Press Ctrl+C to stop...")
        
        while sumo_interface.is_running:
            import time
            time.sleep(1)
            
    except KeyboardInterrupt:
        print("\nStopping simulation...")
    finally:
        sumo_interface.stop()
        print("Simulation stopped.")


if __name__ == "__main__":
    main()
