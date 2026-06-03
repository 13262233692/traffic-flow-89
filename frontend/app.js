class InstancedVehicleRenderer {
    constructor(viewer, modelUri, color) {
        this.viewer = viewer;
        this.modelUri = modelUri;
        this.baseColor = color;
        this.instances = new Map();
        this.modelInstanceCollection = null;
        this.isReady = false;
        this.pendingInstances = [];
        this.show = true;
        this.scale = 1.0;
        
        this._init();
    }
    
    _init() {
        const modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(
            Cesium.Cartesian3.fromDegrees(0, 0, 0)
        );
        
        this.modelInstanceCollection = this.viewer.scene.primitives.add(
            new Cesium.ModelInstanceCollection({
                url: this.modelUri,
                modelMatrix: modelMatrix,
                instances: [],
                minimumPixelSize: 16,
                maximumScale: 100,
                color: this.baseColor,
                colorBlendMode: Cesium.ColorBlendMode.MIX,
                colorBlendAmount: 0.3
            })
        );
        
        this.modelInstanceCollection.readyPromise.then(() => {
            this.isReady = true;
            this._processPendingInstances();
        });
    }
    
    _processPendingInstances() {
        this.pendingInstances.forEach(instance => {
            this._addInstance(instance);
        });
        this.pendingInstances = [];
    }
    
    _createInstance(id, position, heading, color) {
        const hpr = new Cesium.HeadingPitchRoll(heading, 0, 0);
        const orientation = Cesium.Transforms.headingPitchRollQuaternion(position, hpr);
        
        const modelMatrix = Cesium.Matrix4.fromRotationTranslation(
            Cesium.Matrix3.fromQuaternion(orientation),
            position
        );
        
        const scaleMatrix = Cesium.Matrix4.fromScale(
            new Cesium.Cartesian3(this.scale, this.scale, this.scale)
        );
        
        const scaledMatrix = Cesium.Matrix4.multiply(modelMatrix, scaleMatrix, new Cesium.Matrix4());
        
        return {
            id: id,
            modelMatrix: scaledMatrix,
            color: color || this.baseColor
        };
    }
    
    add(id, lon, lat, heading, color) {
        const position = Cesium.Cartesian3.fromDegrees(lon, lat, 2);
        const headingRad = Cesium.Math.toRadians(90 - heading);
        
        const instance = this._createInstance(id, position, headingRad, color);
        
        if (this.isReady) {
            this._addInstance(instance);
        } else {
            this.pendingInstances.push(instance);
        }
    }
    
    _addInstance(instance) {
        try {
            this.modelInstanceCollection.instances.push(instance);
            this.instances.set(instance.id, instance);
        } catch (e) {
            console.warn('Failed to add instance:', e);
        }
    }
    
    update(id, lon, lat, heading, color) {
        const instance = this.instances.get(id);
        if (!instance) {
            this.add(id, lon, lat, heading, color);
            return;
        }
        
        const position = Cesium.Cartesian3.fromDegrees(lon, lat, 2);
        const headingRad = Cesium.Math.toRadians(90 - heading);
        
        const hpr = new Cesium.HeadingPitchRoll(headingRad, 0, 0);
        const orientation = Cesium.Transforms.headingPitchRollQuaternion(position, hpr);
        
        const modelMatrix = Cesium.Matrix4.fromRotationTranslation(
            Cesium.Matrix3.fromQuaternion(orientation),
            position
        );
        
        const scaleMatrix = Cesium.Matrix4.fromScale(
            new Cesium.Cartesian3(this.scale, this.scale, this.scale)
        );
        
        instance.modelMatrix = Cesium.Matrix4.multiply(modelMatrix, scaleMatrix, instance.modelMatrix);
        
        if (color) {
            instance.color = color;
        }
    }
    
    remove(id) {
        const instance = this.instances.get(id);
        if (!instance) return;
        
        const index = this.modelInstanceCollection.instances.indexOf(instance);
        if (index !== -1) {
            this.modelInstanceCollection.instances.splice(index, 1);
        }
        
        this.instances.delete(id);
    }
    
    removeAll() {
        this.modelInstanceCollection.instances = [];
        this.instances.clear();
    }
    
    setScale(scale) {
        this.scale = scale;
        this.instances.forEach((instance, id) => {
            const data = instance._vehicleData;
            if (data) {
                this.update(id, data.lon, data.lat, data.angle, instance.color);
            }
        });
    }
    
    setShow(show) {
        this.show = show;
        if (this.modelInstanceCollection) {
            this.modelInstanceCollection.show = show;
        }
    }
    
    updateAllColors(colorMapFn) {
        this.instances.forEach((instance, id) => {
            const data = instance._vehicleData;
            if (data) {
                instance.color = colorMapFn(data);
            }
        });
    }
    
    pick(ray) {
        if (!this.isReady || !this.show) return null;
        
        const scene = this.viewer.scene;
        const intersection = Cesium.IntersectionTests.rayModelInstanceCollection(
            ray,
            this.modelInstanceCollection
        );
        
        if (intersection) {
            return {
                instance: intersection.instance,
                primitive: this.modelInstanceCollection
            };
        }
        
        return null;
    }
    
    destroy() {
        if (this.modelInstanceCollection) {
            this.viewer.scene.primitives.remove(this.modelInstanceCollection);
        }
        this.instances.clear();
    }
}


class TrafficFlowVisualization {
    constructor() {
        this.viewer = null;
        this.websocket = null;
        this.vehicleRenderers = new Map();
        this.vehicleEntities = new Map();
        this.heatmapEntities = [];
        this.vehicleData = new Map();
        this.vehicleToRenderer = new Map();
        this.isConnected = false;
        this.frameCount = 0;
        this.lastFpsUpdate = 0;
        this.currentFps = 0;
        this.batchUpdateBuffer = [];
        this.lastUpdateTime = 0;
        this.updateInterval = 50;
        
        this.trafficLights = new Map();
        this.trafficLightEntities = new Map();
        this.intersectionFlows = new Map();
        this.optimizationResults = new Map();
        this.appliedOptimizations = new Set();
        
        this.baselineMetrics = null;
        this.optimizedMetrics = null;
        
        this.config = {
            wsUrl: 'ws://localhost:8765',
            vehicleScale: 3,
            vehicleColorMode: 'type',
            showVehicles: true,
            showTrafficLights: true,
            showHeatmap: false,
            showLabels: false,
            heatmapIntensity: 5,
            heatmapSize: 20,
            centerLongitude: 116.397,
            centerLatitude: 39.908,
            defaultHeight: 500,
            useInstancedRendering: true
        };
        
        this.vehicleColors = {
            'car': Cesium.Color.fromCssColorString('#2196f3'),
            'truck': Cesium.Color.fromCssColorString('#ff9800'),
            'bus': Cesium.Color.fromCssColorString('#4caf50'),
            'motorcycle': Cesium.Color.fromCssColorString('#e91e63'),
            'default': Cesium.Color.fromCssColorString('#9c27b0')
        };
        
        this.vehicleModelUri = 'https://cesium.com/downloads/cesiumjs/releases/1.114/Build/Cesium/Assets/Models/CesiumMilkTruck/CesiumMilkTruck.glb';
        
        this.init();
    }
    
    init() {
        this.initCesium();
        this.initVehicleRenderers();
        this.initEventListeners();
        this.updateFps();
    }
    
    initCesium() {
        Cesium.Ion.defaultAccessToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiJlYWE1OWUxNy1mMWZiLTQzYjYtYTQ0OS1kMWFjYmFkNjc5YzciLCJpZCI6NTc3MzMsImlhdCI6MTYyMjE4NjU1Nn0.XcKpgANiY19MC4bdFUXMVEBToBmqS8kuYpUlxJHYZxk';
        
        this.viewer = new Cesium.Viewer('cesiumContainer', {
            animation: false,
            timeline: false,
            baseLayerPicker: true,
            geocoder: true,
            homeButton: true,
            sceneModePicker: true,
            navigationHelpButton: false,
            fullscreenButton: true,
            infoBox: false,
            selectionIndicator: true,
            imageryProvider: new Cesium.UrlTemplateImageryProvider({
                url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
                credit: 'Tiles © Esri'
            })
        });
        
        this.viewer.scene.globe.depthTestAgainstTerrain = true;
        this.viewer.scene.fog.enabled = true;
        this.viewer.scene.fog.density = 0.0002;
        
        this.viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(
                this.config.centerLongitude,
                this.config.centerLatitude,
                this.config.defaultHeight
            ),
            orientation: {
                heading: Cesium.Math.toRadians(0),
                pitch: Cesium.Math.toRadians(-45),
                roll: 0
            }
        });
        
        this.setupPickHandler();
        this.setupRenderLoop();
    }
    
    initVehicleRenderers() {
        for (const [type, color] of Object.entries(this.vehicleColors)) {
            const renderer = new InstancedVehicleRenderer(
                this.viewer,
                this.vehicleModelUri,
                color
            );
            renderer.setScale(this.config.vehicleScale * 0.5);
            renderer.setShow(this.config.showVehicles);
            this.vehicleRenderers.set(type, renderer);
        }
    }
    
    getOrCreateRenderer(type) {
        let renderer = this.vehicleRenderers.get(type);
        if (!renderer) {
            renderer = new InstancedVehicleRenderer(
                this.viewer,
                this.vehicleModelUri,
                this.vehicleColors.default
            );
            renderer.setScale(this.config.vehicleScale * 0.5);
            renderer.setShow(this.config.showVehicles);
            this.vehicleRenderers.set(type, renderer);
        }
        return renderer;
    }
    
    getTrafficLightColor(colorName) {
        const colors = {
            'red': Cesium.Color.RED,
            'yellow': Cesium.Color.YELLOW,
            'green': Cesium.Color.GREEN
        };
        return colors[colorName] || Cesium.Color.RED;
    }
    
    createTrafficLightEntity(tlData) {
        const position = Cesium.Cartesian3.fromDegrees(tlData.lon, tlData.lat, 8);
        const color = this.getTrafficLightColor(tlData.color);
        
        const entity = this.viewer.entities.add({
            id: `tl_${tlData.id}`,
            position: position,
            name: `信号灯 ${tlData.id}`,
            point: {
                pixelSize: 16,
                color: color,
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            label: {
                text: `${tlData.id}`,
                font: 'bold 11px sans-serif',
                fillColor: color,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 2,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                pixelOffset: new Cesium.Cartesian2(0, -25),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            properties: {
                tlData: tlData
            }
        });
        
        this.trafficLightEntities.set(tlData.id, entity);
        return entity;
    }
    
    updateTrafficLight(tlData) {
        let entity = this.trafficLightEntities.get(tlData.id);
        
        if (!entity) {
            entity = this.createTrafficLightEntity(tlData);
        }
        
        const color = this.getTrafficLightColor(tlData.color);
        entity.point.color = color;
        entity.label.fillColor = color;
        entity.properties.tlData = tlData;
        
        entity.point.show = this.config.showTrafficLights;
        entity.label.show = this.config.showTrafficLights;
    }
    
    updateTrafficLights(trafficLights) {
        const activeIds = new Set();
        
        for (const tlId in trafficLights) {
            const tlData = trafficLights[tlId];
            activeIds.add(tlId);
            this.trafficLights.set(tlId, tlData);
            this.updateTrafficLight(tlData);
        }
        
        for (const [tlId, entity] of this.trafficLightEntities) {
            if (!activeIds.has(tlId)) {
                this.viewer.entities.remove(entity);
                this.trafficLightEntities.delete(tlId);
                this.trafficLights.delete(tlId);
            }
        }
    }
    
    updateIntersectionFlows(flows) {
        for (const tlId in flows) {
            this.intersectionFlows.set(tlId, flows[tlId]);
        }
    }
    
    updateOptimizationResults(results) {
        for (const tlId in results) {
            this.optimizationResults.set(tlId, results[tlId]);
        }
        this.renderOptimizationList();
        this.updateSignalOptimizationStats();
        this.updateComparisonMetrics();
    }
    
    renderOptimizationList() {
        const container = document.getElementById('optimizationList');
        
        if (this.optimizationResults.size === 0) {
            container.innerHTML = '<div class="empty-state">等待优化分析结果...</div>';
            return;
        }
        
        let html = '';
        const sortedResults = Array.from(this.optimizationResults.values())
            .sort((a, b) => {
                const order = { 'F': 0, 'E': 1, 'D': 2, 'C': 3, 'B': 4, 'A': 5 };
                return (order[a.level_of_service] || 0) - (order[b.level_of_service] || 0);
            });
        
        for (const result of sortedResults) {
            const isApplied = this.appliedOptimizations.has(result.tl_id);
            const flowData = this.intersectionFlows.get(result.tl_id) || {};
            const totalWaiting = Object.values(flowData.waiting_vehicles || {}).reduce((a, b) => a + b, 0);
            
            html += `
                <div class="optimization-item ${isApplied ? 'applied' : ''}" data-tl-id="${result.tl_id}">
                    <div class="optimization-header">
                        <span class="optimization-title">🚦 ${result.tl_id}</span>
                        <span class="los-badge los-${result.level_of_service}">LOS ${result.level_of_service}</span>
                    </div>
                    <div class="optimization-details">
                        <div><span>等待车辆:</span><span>${totalWaiting} 辆</span></div>
                        <div><span>总流量:</span><span>${Math.round(flowData.total_volume || 0)} 辆/小时</span></div>
                        <div><span>周期时长:</span><span>${Math.round(result.optimized_cycle)}s</span></div>
                        <div><span>预计延误减少:</span><span style="color: #66bb6a;">${result.estimated_delay_reduction.toFixed(1)}%</span></div>
                    </div>
                    ${result.recommendations && result.recommendations.length > 0 ? `
                        <div class="optimization-recommendation">
                            ${result.recommendations[0]}
                        </div>
                    ` : ''}
                    <div class="optimization-actions">
                        <button class="btn ${isApplied ? 'btn-success' : 'btn-primary'}" 
                                onclick="app.applyOptimization('${result.tl_id}')"
                                ${isApplied ? 'disabled' : ''}>
                            ${isApplied ? '✓ 已应用' : '应用优化'}
                        </button>
                    </div>
                </div>
            `;
        }
        
        container.innerHTML = html;
    }
    
    updateSignalOptimizationStats() {
        document.getElementById('tlCount').textContent = this.trafficLights.size;
        document.getElementById('tlOptimized').textContent = this.appliedOptimizations.size;
        
        if (this.optimizationResults.size > 0) {
            const losValues = Array.from(this.optimizationResults.values()).map(r => r.level_of_service);
            const losOrder = { 'A': 6, 'B': 5, 'C': 4, 'D': 3, 'E': 2, 'F': 1 };
            const avgLOS = losValues.reduce((sum, los) => sum + (losOrder[los] || 0), 0) / losValues.length;
            const reverseOrder = ['', 'F', 'E', 'D', 'C', 'B', 'A'];
            document.getElementById('avgLOS').textContent = reverseOrder[Math.round(avgLOS)] || '-';
        }
        
        const hasResults = this.optimizationResults.size > 0;
        document.getElementById('btnApplyAllOptimizations').disabled = !hasResults;
        document.getElementById('btnResetTrafficLights').disabled = this.appliedOptimizations.size === 0;
    }
    
    updateComparisonMetrics() {
        if (this.optimizationResults.size === 0) return;
        
        const results = Array.from(this.optimizationResults.values());
        
        let totalDelayBefore = 0;
        let totalDelayAfter = 0;
        let totalWaitingBefore = 0;
        let totalQueueBefore = 0;
        
        for (const result of results) {
            const flowData = this.intersectionFlows.get(result.tl_id);
            const waitingVehicles = Object.values(flowData?.waiting_vehicles || {}).reduce((a, b) => a + b, 0);
            const queueLengths = Object.values(flowData?.queue_lengths || {}).reduce((a, b) => a + b, 0);
            
            totalDelayBefore += waitingVehicles * 5;
            totalDelayAfter += waitingVehicles * 5 * (1 - result.estimated_delay_reduction / 100);
            totalWaitingBefore += waitingVehicles;
            totalQueueBefore += queueLengths;
        }
        
        const avgDelayBefore = totalDelayBefore / Math.max(results.length, 1);
        const avgDelayAfter = totalDelayAfter / Math.max(results.length, 1);
        const improvement = ((avgDelayBefore - avgDelayAfter) / Math.max(avgDelayBefore, 0.01)) * 100;
        
        if (!this.baselineMetrics) {
            this.baselineMetrics = {
                avgDelay: avgDelayBefore,
                totalWaiting: totalWaitingBefore,
                avgQueue: totalQueueBefore / Math.max(results.length, 1)
            };
        }
        
        this.optimizedMetrics = {
            avgDelay: avgDelayAfter,
            improvement: improvement
        };
        
        document.getElementById('delayBefore').textContent = `${avgDelayBefore.toFixed(1)}s`;
        document.getElementById('delayAfter').textContent = `${avgDelayAfter.toFixed(1)}s`;
        document.getElementById('improvementFill').style.width = `${Math.min(improvement, 100)}%`;
        document.getElementById('improvementText').textContent = `预计延误减少: ${improvement.toFixed(1)}%`;
        
        let totalWaiting = 0;
        for (const flow of this.intersectionFlows.values()) {
            totalWaiting += Object.values(flow.waiting_vehicles || {}).reduce((a, b) => a + b, 0);
        }
        document.getElementById('totalWaiting').textContent = totalWaiting;
    }
    
    applyOptimization(tlId) {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) return;
        
        this.websocket.send(JSON.stringify({
            type: 'apply_optimization',
            tl_id: tlId
        }));
    }
    
    applyAllOptimizations() {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) return;
        
        this.websocket.send(JSON.stringify({
            type: 'apply_all_optimizations'
        }));
    }
    
    resetTrafficLights() {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) return;
        
        this.websocket.send(JSON.stringify({
            type: 'reset_traffic_lights'
        }));
    }
    
    toggleTrafficLights(show) {
        this.config.showTrafficLights = show;
        for (const entity of this.trafficLightEntities.values()) {
            if (entity.point) entity.point.show = show;
            if (entity.label) entity.label.show = show;
        }
    }
    
    setupPickHandler() {
        const handler = new Cesium.ScreenSpaceEventHandler(this.viewer.scene.canvas);
        const tooltip = document.getElementById('tooltip');
        
        handler.setInputAction((movement) => {
            const ray = this.viewer.camera.getPickRay(movement.endPosition);
            
            let pickedData = null;
            
            for (const renderer of this.vehicleRenderers.values()) {
                const result = renderer.pick(ray);
                if (result && result.instance) {
                    const vehicleId = result.instance.id;
                    if (this.vehicleData.has(vehicleId)) {
                        pickedData = this.vehicleData.get(vehicleId);
                        break;
                    }
                }
            }
            
            if (pickedData) {
                this.showTooltip(tooltip, movement.endPosition, pickedData);
            } else {
                const pickedFeature = this.viewer.scene.pick(movement.endPosition);
                if (Cesium.defined(pickedFeature) && pickedFeature.id) {
                    const entityId = pickedFeature.id.id;
                    if (this.vehicleData.has(entityId)) {
                        const data = this.vehicleData.get(entityId);
                        this.showTooltip(tooltip, movement.endPosition, data);
                        return;
                    }
                }
                tooltip.classList.remove('visible');
            }
        }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    }
    
    showTooltip(tooltip, position, data) {
        const speedKmh = (data.speed * 3.6).toFixed(1);
        
        tooltip.innerHTML = `
            <div class="tooltip-title">🚗 ${data.id}</div>
            <div class="tooltip-row">
                <span class="tooltip-label">类型:</span>
                <span class="tooltip-value">${data.type}</span>
            </div>
            <div class="tooltip-row">
                <span class="tooltip-label">速度:</span>
                <span class="tooltip-value">${speedKmh} km/h</span>
            </div>
            <div class="tooltip-row">
                <span class="tooltip-label">经度:</span>
                <span class="tooltip-value">${data.lon.toFixed(6)}°</span>
            </div>
            <div class="tooltip-row">
                <span class="tooltip-label">纬度:</span>
                <span class="tooltip-value">${data.lat.toFixed(6)}°</span>
            </div>
            <div class="tooltip-row">
                <span class="tooltip-label">道路:</span>
                <span class="tooltip-value">${data.edge_id}</span>
            </div>
        `;
        
        tooltip.style.left = `${position.x + 15}px`;
        tooltip.style.top = `${position.y + 15}px`;
        tooltip.classList.add('visible');
    }
    
    setupRenderLoop() {
        this.viewer.scene.postRender.addEventListener(() => {
            this.frameCount++;
        });
    }
    
    updateFps() {
        const now = performance.now();
        if (now - this.lastFpsUpdate >= 1000) {
            this.currentFps = Math.round(this.frameCount * 1000 / (now - this.lastFpsUpdate));
            document.getElementById('fps').textContent = `${this.currentFps} FPS`;
            this.frameCount = 0;
            this.lastFpsUpdate = now;
        }
        requestAnimationFrame(() => this.updateFps());
    }
    
    connectWebSocket() {
        if (this.isConnected) return;
        
        this.updateStatus('connecting', '连接中...');
        document.getElementById('btnConnect').disabled = true;
        
        try {
            this.websocket = new WebSocket(this.config.wsUrl);
            
            this.websocket.onopen = () => {
                this.isConnected = true;
                this.updateStatus('connected', '已连接');
                document.getElementById('btnConnect').disabled = true;
                document.getElementById('btnDisconnect').disabled = false;
                console.log('WebSocket connected');
            };
            
            this.websocket.onmessage = (event) => {
                try {
                    const message = JSON.parse(event.data);
                    this.handleMessage(message);
                } catch (e) {
                    console.error('Error parsing message:', e);
                }
            };
            
            this.websocket.onclose = () => {
                this.isConnected = false;
                this.updateStatus('disconnected', '未连接');
                document.getElementById('btnConnect').disabled = false;
                document.getElementById('btnDisconnect').disabled = true;
                console.log('WebSocket disconnected');
            };
            
            this.websocket.onerror = (error) => {
                console.error('WebSocket error:', error);
                this.updateStatus('disconnected', '连接错误');
            };
            
        } catch (e) {
            console.error('Failed to connect:', e);
            this.updateStatus('disconnected', '连接失败');
            document.getElementById('btnConnect').disabled = false;
        }
    }
    
    disconnectWebSocket() {
        if (this.websocket) {
            this.websocket.close();
            this.websocket = null;
        }
    }
    
    updateStatus(state, text) {
        const statusElement = document.getElementById('wsStatus');
        statusElement.className = `status-badge ${state}`;
        statusElement.textContent = text;
    }
    
    handleMessage(message) {
        switch (message.type) {
            case 'vehicle_update':
                this.handleVehicleUpdate(message.data);
                break;
            case 'heatmap_update':
                this.handleHeatmapUpdate(message.data);
                break;
            case 'initial_state':
                this.handleInitialState(message.data);
                break;
            case 'traffic_light_update':
                this.handleTrafficLightUpdate(message.data);
                break;
            case 'optimization_applied':
                this.handleOptimizationApplied(message.data);
                break;
            case 'all_optimizations_applied':
                this.handleAllOptimizationsApplied(message.data);
                break;
            case 'traffic_lights_reset':
                this.handleTrafficLightsReset(message.data);
                break;
        }
    }
    
    handleTrafficLightUpdate(data) {
        if (data.traffic_lights) {
            this.updateTrafficLights(data.traffic_lights);
        }
        if (data.intersection_flows) {
            this.updateIntersectionFlows(data.intersection_flows);
        }
        if (data.optimization_results) {
            this.updateOptimizationResults(data.optimization_results);
        }
    }
    
    handleOptimizationApplied(data) {
        if (data.success) {
            this.appliedOptimizations.add(data.tl_id);
            this.renderOptimizationList();
            this.updateSignalOptimizationStats();
        }
    }
    
    handleAllOptimizationsApplied(data) {
        for (const tlId in data.results) {
            if (data.results[tlId]) {
                this.appliedOptimizations.add(tlId);
            }
        }
        this.renderOptimizationList();
        this.updateSignalOptimizationStats();
    }
    
    handleTrafficLightsReset(data) {
        if (data.success) {
            this.appliedOptimizations.clear();
            this.renderOptimizationList();
            this.updateSignalOptimizationStats();
        }
    }
    
    handleVehicleUpdate(data) {
        document.getElementById('simTime').textContent = `${data.time.toFixed(1)}s`;
        document.getElementById('vehicleCount').textContent = data.total_vehicles;
        
        this.batchUpdateBuffer.push(data.vehicles);
        
        const now = performance.now();
        if (now - this.lastUpdateTime >= this.updateInterval) {
            this.processBatchUpdate();
            this.lastUpdateTime = now;
        }
        
        this.updateStats(data.vehicles);
    }
    
    handleInitialState(data) {
        document.getElementById('simTime').textContent = `${data.time.toFixed(1)}s`;
        this.clearAllVehicles();
        this.batchUpdateBuffer.push(data.vehicles);
        this.processBatchUpdate();
        
        if (data.traffic_lights) {
            this.updateTrafficLights(data.traffic_lights);
        }
        if (data.intersection_flows) {
            this.updateIntersectionFlows(data.intersection_flows);
        }
        if (data.optimization_results) {
            this.updateOptimizationResults(data.optimization_results);
        }
    }
    
    processBatchUpdate() {
        if (this.batchUpdateBuffer.length === 0) return;
        
        const allVehicles = new Map();
        
        for (const batch of this.batchUpdateBuffer) {
            for (const vehicle of batch) {
                allVehicles.set(vehicle.id, vehicle);
            }
        }
        
        this.batchUpdateBuffer = [];
        
        const activeIds = new Set();
        const vehiclesToAdd = [];
        const vehiclesToUpdate = [];
        
        for (const [id, vehicle] of allVehicles) {
            activeIds.add(id);
            this.vehicleData.set(id, vehicle);
            
            if (this.vehicleToRenderer.has(id)) {
                vehiclesToUpdate.push(vehicle);
            } else {
                vehiclesToAdd.push(vehicle);
            }
        }
        
        if (this.config.useInstancedRendering) {
            for (const vehicle of vehiclesToAdd) {
                this.addVehicleInstanced(vehicle);
            }
            
            for (const vehicle of vehiclesToUpdate) {
                this.updateVehicleInstanced(vehicle);
            }
        } else {
            for (const vehicle of vehiclesToAdd) {
                this.createVehicleEntity(vehicle);
            }
            
            for (const vehicle of vehiclesToUpdate) {
                this.updateVehicleEntity(vehicle);
            }
        }
        
        for (const [id, rendererType] of this.vehicleToRenderer) {
            if (!activeIds.has(id)) {
                this.removeVehicle(id);
            }
        }
        
        if (this.config.vehicleColorMode === 'speed' && this.config.useInstancedRendering) {
            this.updateAllVehicleColors();
        }
    }
    
    addVehicleInstanced(vehicle) {
        if (!this.config.showVehicles) return;
        
        const renderer = this.getOrCreateRenderer(vehicle.type);
        const color = this.getVehicleColor(vehicle);
        
        renderer.add(vehicle.id, vehicle.lon, vehicle.lat, vehicle.angle, color);
        this.vehicleToRenderer.set(vehicle.id, vehicle.type);
        
        const instance = renderer.instances.get(vehicle.id);
        if (instance) {
            instance._vehicleData = vehicle;
        }
    }
    
    updateVehicleInstanced(vehicle) {
        if (!this.config.showVehicles) return;
        
        const rendererType = this.vehicleToRenderer.get(vehicle.id);
        if (!rendererType) {
            this.addVehicleInstanced(vehicle);
            return;
        }
        
        let renderer = this.vehicleRenderers.get(rendererType);
        if (!renderer) {
            renderer = this.getOrCreateRenderer(vehicle.type);
        }
        
        const color = this.config.vehicleColorMode === 'type' 
            ? this.vehicleColors[vehicle.type] || this.vehicleColors.default
            : this.getVehicleColor(vehicle);
        
        renderer.update(vehicle.id, vehicle.lon, vehicle.lat, vehicle.angle, color);
        this.vehicleToRenderer.set(vehicle.id, vehicle.type);
        
        const instance = renderer.instances.get(vehicle.id);
        if (instance) {
            instance._vehicleData = vehicle;
        }
    }
    
    removeVehicle(id) {
        const rendererType = this.vehicleToRenderer.get(id);
        if (rendererType) {
            const renderer = this.vehicleRenderers.get(rendererType);
            if (renderer) {
                renderer.remove(id);
            }
        }
        this.vehicleToRenderer.delete(id);
        this.vehicleData.delete(id);
    }
    
    clearAllVehicles() {
        for (const renderer of this.vehicleRenderers.values()) {
            renderer.removeAll();
        }
        this.vehicleToRenderer.clear();
        this.vehicleData.clear();
    }
    
    handleHeatmapUpdate(data) {
        if (this.config.showHeatmap) {
            this.updateHeatmap(data);
        }
    }
    
    updateVehicles(vehicles) {
        if (!this.config.showVehicles || this.config.useInstancedRendering) return;
        
        const activeIds = new Set();
        
        vehicles.forEach(vehicle => {
            activeIds.add(vehicle.id);
            this.vehicleData.set(vehicle.id, vehicle);
            
            if (this.vehicleEntities.has(vehicle.id)) {
                this.updateVehicleEntity(vehicle);
            } else {
                this.createVehicleEntity(vehicle);
            }
        });
        
        for (const [id, entity] of this.vehicleEntities) {
            if (!activeIds.has(id)) {
                this.viewer.entities.remove(entity);
                this.vehicleEntities.delete(id);
                this.vehicleData.delete(id);
            }
        }
    }
    
    createVehicleEntity(vehicle) {
        const color = this.getVehicleColor(vehicle);
        const heading = Cesium.Math.toRadians(90 - vehicle.angle);
        
        const position = Cesium.Cartesian3.fromDegrees(vehicle.lon, vehicle.lat, 2);
        const hpr = new Cesium.HeadingPitchRoll(heading, 0, 0);
        const orientation = Cesium.Transforms.headingPitchRollQuaternion(position, hpr);
        
        const entity = this.viewer.entities.add({
            id: vehicle.id,
            position: position,
            orientation: orientation,
            model: {
                uri: this.vehicleModelUri,
                scale: this.config.vehicleScale * 0.5,
                minimumPixelSize: 16,
                maximumScale: 100,
                color: color,
                colorBlendMode: Cesium.ColorBlendMode.MIX,
                colorBlendAmount: 0.3
            },
            label: this.config.showLabels ? {
                text: vehicle.id,
                font: '10px sans-serif',
                fillColor: Cesium.Color.WHITE,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 2,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                pixelOffset: new Cesium.Cartesian2(0, -20)
            } : undefined,
            properties: {
                vehicleData: vehicle
            }
        });
        
        this.vehicleEntities.set(vehicle.id, entity);
    }
    
    updateVehicleEntity(vehicle) {
        const entity = this.vehicleEntities.get(vehicle.id);
        if (!entity) return;
        
        const heading = Cesium.Math.toRadians(90 - vehicle.angle);
        const position = Cesium.Cartesian3.fromDegrees(vehicle.lon, vehicle.lat, 2);
        const hpr = new Cesium.HeadingPitchRoll(heading, 0, 0);
        const orientation = Cesium.Transforms.headingPitchRollQuaternion(position, hpr);
        
        entity.position = position;
        entity.orientation = orientation;
        
        if (this.config.vehicleColorMode === 'speed' && entity.model) {
            entity.model.color = this.getSpeedColor(vehicle.speed);
        }
    }
    
    getVehicleColor(vehicle) {
        switch (this.config.vehicleColorMode) {
            case 'type':
                return this.vehicleColors[vehicle.type] || this.vehicleColors.default;
            case 'speed':
                return this.getSpeedColor(vehicle.speed);
            case 'random':
                return Cesium.Color.fromRandom({ alpha: 1.0 });
            default:
                return this.vehicleColors.default;
        }
    }
    
    getSpeedColor(speed) {
        const maxSpeed = 30;
        const ratio = Math.min(speed / maxSpeed, 1);
        
        if (ratio < 0.3) {
            return Cesium.Color.RED;
        } else if (ratio < 0.6) {
            return Cesium.Color.YELLOW;
        } else {
            return Cesium.Color.GREEN;
        }
    }
    
    updateAllVehicleColors() {
        if (!this.config.useInstancedRendering) return;
        
        for (const renderer of this.vehicleRenderers.values()) {
            renderer.updateAllColors((data) => this.getVehicleColor(data));
        }
    }
    
    updateHeatmap(data) {
        this.clearHeatmap();
        
        data.forEach(point => {
            const intensity = Math.min(point.congestion_level * this.config.heatmapIntensity, 1);
            const color = this.getHeatmapColor(intensity);
            
            const entity = this.viewer.entities.add({
                position: Cesium.Cartesian3.fromDegrees(point.lon, point.lat, 1),
                ellipse: {
                    semiMinorAxis: this.config.heatmapSize,
                    semiMajorAxis: this.config.heatmapSize,
                    height: 0,
                    material: color.withAlpha(intensity * 0.6),
                    outline: false
                }
            });
            
            this.heatmapEntities.push(entity);
        });
    }
    
    getHeatmapColor(intensity) {
        if (intensity < 0.25) {
            return Cesium.Color.GREEN;
        } else if (intensity < 0.5) {
            return Cesium.Color.YELLOW;
        } else if (intensity < 0.75) {
            return Cesium.Color.ORANGE;
        } else {
            return Cesium.Color.RED;
        }
    }
    
    clearHeatmap() {
        this.heatmapEntities.forEach(entity => {
            this.viewer.entities.remove(entity);
        });
        this.heatmapEntities = [];
    }
    
    updateStats(vehicles) {
        if (vehicles.length === 0) {
            document.getElementById('avgSpeed').textContent = '0 m/s';
            document.getElementById('congestedEdges').textContent = '0';
            return;
        }
        
        const totalSpeed = vehicles.reduce((sum, v) => sum + v.speed, 0);
        const avgSpeed = (totalSpeed / vehicles.length).toFixed(1);
        document.getElementById('avgSpeed').textContent = `${avgSpeed} m/s`;
        
        const edgeCounts = {};
        vehicles.forEach(v => {
            edgeCounts[v.edge_id] = (edgeCounts[v.edge_id] || 0) + 1;
        });
        
        const congested = Object.values(edgeCounts).filter(count => count > 5).length;
        document.getElementById('congestedEdges').textContent = congested;
    }
    
    updateVehicleScale(scale) {
        this.config.vehicleScale = scale;
        
        if (this.config.useInstancedRendering) {
            for (const renderer of this.vehicleRenderers.values()) {
                renderer.setScale(scale * 0.5);
            }
        } else {
            this.vehicleEntities.forEach(entity => {
                if (entity.model) {
                    entity.model.scale = scale * 0.5;
                }
            });
        }
    }
    
    updateVehicleColorMode(mode) {
        this.config.vehicleColorMode = mode;
        
        if (this.config.useInstancedRendering) {
            this.updateAllVehicleColors();
        } else {
            if (mode === 'speed') {
                this.vehicleData.forEach((data, id) => {
                    const entity = this.vehicleEntities.get(id);
                    if (entity && entity.model) {
                        entity.model.color = this.getSpeedColor(data.speed);
                    }
                });
            } else {
                this.vehicleData.forEach((data, id) => {
                    const entity = this.vehicleEntities.get(id);
                    if (entity && entity.model) {
                        entity.model.color = this.getVehicleColor(data);
                    }
                });
            }
        }
    }
    
    toggleVehicles(show) {
        this.config.showVehicles = show;
        
        if (this.config.useInstancedRendering) {
            for (const renderer of this.vehicleRenderers.values()) {
                renderer.setShow(show);
            }
        } else {
            this.vehicleEntities.forEach(entity => {
                entity.show = show;
            });
        }
    }
    
    toggleHeatmap(show) {
        this.config.showHeatmap = show;
        if (!show) {
            this.clearHeatmap();
        } else if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
            this.websocket.send(JSON.stringify({ type: 'request_heatmap' }));
        }
    }
    
    toggleLabels(show) {
        this.config.showLabels = show;
        if (!this.config.useInstancedRendering) {
            this.vehicleEntities.forEach(entity => {
                if (entity.label) {
                    entity.label.show = show;
                }
            });
        }
    }
    
    setTopDownView() {
        this.viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(
                this.config.centerLongitude,
                this.config.centerLatitude,
                1000
            ),
            orientation: {
                heading: Cesium.Math.toRadians(0),
                pitch: Cesium.Math.toRadians(-90),
                roll: 0
            }
        });
    }
    
    setPerspectiveView() {
        this.viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(
                this.config.centerLongitude,
                this.config.centerLatitude,
                500
            ),
            orientation: {
                heading: Cesium.Math.toRadians(0),
                pitch: Cesium.Math.toRadians(-45),
                roll: 0
            }
        });
    }
    
    switchRenderMode(mode) {
        const useInstanced = mode === 'instanced';
        if (this.config.useInstancedRendering === useInstanced) return;
        
        this.config.useInstancedRendering = useInstanced;
        
        const currentVehicles = Array.from(this.vehicleData.values());
        
        if (useInstanced) {
            for (const [id, entity] of this.vehicleEntities) {
                this.viewer.entities.remove(entity);
            }
            this.vehicleEntities.clear();
            
            if (this.vehicleRenderers.size === 0) {
                this.initVehicleRenderers();
            }
            
            for (const vehicle of currentVehicles) {
                this.addVehicleInstanced(vehicle);
            }
        } else {
            this.clearAllVehicles();
            
            for (const vehicle of currentVehicles) {
                this.createVehicleEntity(vehicle);
            }
        }
        
        console.log(`Switched to ${useInstanced ? 'instanced' : 'classic'} rendering mode`);
    }
    
    initEventListeners() {
        document.getElementById('btnConnect').addEventListener('click', () => {
            this.connectWebSocket();
        });
        
        document.getElementById('btnDisconnect').addEventListener('click', () => {
            this.disconnectWebSocket();
        });
        
        document.getElementById('showVehicles').addEventListener('change', (e) => {
            this.toggleVehicles(e.target.checked);
        });
        
        document.getElementById('showHeatmap').addEventListener('change', (e) => {
            this.toggleHeatmap(e.target.checked);
        });
        
        document.getElementById('showTrafficLights').addEventListener('change', (e) => {
            this.toggleTrafficLights(e.target.checked);
        });
        
        document.getElementById('showLabels').addEventListener('change', (e) => {
            this.toggleLabels(e.target.checked);
        });
        
        document.getElementById('btnApplyAllOptimizations').addEventListener('click', () => {
            this.applyAllOptimizations();
        });
        
        document.getElementById('btnResetTrafficLights').addEventListener('click', () => {
            this.resetTrafficLights();
        });
        
        document.getElementById('renderMode').addEventListener('change', (e) => {
            this.switchRenderMode(e.target.value);
        });
        
        document.getElementById('updateInterval').addEventListener('input', (e) => {
            const value = parseInt(e.target.value);
            document.getElementById('updateIntervalValue').textContent = `${value}ms`;
            this.updateInterval = value;
        });
        
        document.getElementById('vehicleScale').addEventListener('input', (e) => {
            const value = parseInt(e.target.value);
            document.getElementById('vehicleScaleValue').textContent = value;
            this.updateVehicleScale(value);
        });
        
        document.getElementById('vehicleColorMode').addEventListener('change', (e) => {
            this.updateVehicleColorMode(e.target.value);
        });
        
        document.getElementById('heatmapIntensity').addEventListener('input', (e) => {
            document.getElementById('heatmapIntensityValue').textContent = e.target.value;
            this.config.heatmapIntensity = parseInt(e.target.value);
        });
        
        document.getElementById('heatmapSize').addEventListener('input', (e) => {
            document.getElementById('heatmapSizeValue').textContent = e.target.value;
            this.config.heatmapSize = parseInt(e.target.value);
        });
        
        document.getElementById('btnTopDown').addEventListener('click', () => {
            this.setTopDownView();
        });
        
        document.getElementById('btnPerspective').addEventListener('click', () => {
            this.setPerspectiveView();
        });
        
        document.getElementById('togglePanel').addEventListener('click', () => {
            const panel = document.getElementById('controlPanel');
            const toggle = document.getElementById('togglePanel');
            
            panel.classList.toggle('collapsed');
            toggle.classList.toggle('collapsed');
            toggle.textContent = panel.classList.contains('collapsed') ? '▶' : '◀';
        });
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.app = new TrafficFlowVisualization();
});
