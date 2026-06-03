@echo off
echo Building SUMO network...
netconvert --node-files=simple_net.nod.xml --edge-files=simple_net.edg.xml --output-file=simple_net.net.xml --proj.utm --offset.x=0 --offset.y=0
echo Done!
pause
