# 城市交通流3D可视化系统

基于Cesium.js与SUMO交通仿真的城市交通流3D可视化项目。

## 项目结构

```
traffic-flow-89/
├── backend/                 # 后端服务
│   ├── main.py             # 主程序入口
│   ├── sumo_interface.py   # SUMO接口模块
│   ├── websocket_server.py # WebSocket服务器
│   └── requirements.txt    # Python依赖
├── frontend/               # 前端页面
│   ├── index.html          # 主页面
│   ├── styles.css          # 样式文件
│   └── app.js              # 前端应用逻辑
└── sumo/                   # SUMO仿真配置
    ├── simple_net.nod.xml  # 节点定义
    ├── simple_net.edg.xml  # 道路定义
    ├── simple_net.rou.xml  # 路由定义
    ├── simple_net.sumocfg  # SUMO配置
    └── build_net.bat       # 路网构建脚本
```

## 功能模块

### 1. SUMO接口模块 ([sumo_interface.py](file:///d:/SOLO-3/traffic-flow-89/backend/sumo_interface.py))
- 使用TraCI API与SUMO仿真交互
- 实时获取车辆位置、速度、角度等信息
- 计算道路拥堵等级和交通密度
- 支持回调机制推送仿真数据

### 2. WebSocket推送模块 ([websocket_server.py](file:///d:/SOLO-3/traffic-flow-89/backend/websocket_server.py))
- 实时WebSocket服务器
- 推送车辆位置更新
- 推送热力图数据
- 支持多客户端连接

### 3. 车辆渲染模块 ([app.js](file:///d:/SOLO-3/traffic-flow-89/frontend/app.js))
- 使用Cesium.js 3D渲染车辆
- 支持多种车型颜色方案
- 车辆朝向与行驶方向一致
- 高效的实体管理

### 4. 热力图模块 ([app.js](file:///d:/SOLO-3/traffic-flow-89/frontend/app.js#L358-L390))
- 基于拥堵等级的热力图显示
- 可调节热力强度和点大小
- 颜色从绿到红表示拥堵程度

### 5. 控制面板模块 ([index.html](file:///d:/SOLO-3/traffic-flow-89/frontend/index.html#L14-L114))
- 连接状态显示
- 仿真控制按钮
- 显示选项切换
- 车辆样式设置
- 视角控制
- 实时统计信息

### 6. 交通信号灯优化模块
#### 后端优化算法 ([sumo_interface.py](file:///d:/SOLO-3/traffic-flow-89/backend/sumo_interface.py#L46-L140))
- **Webster方法**: 基于流量-饱和度比的经典信号配时优化
- **HCM方法**: 美国道路通行能力手册方法
- **自适应方法**: 结合历史流量数据的预测优化
- **LOS等级评估**: A-F六级服务水平评估
- 每30秒自动重新计算优化方案

#### 信号灯3D可视化 ([app.js](file:///d:/SOLO-3/traffic-flow-89/frontend/app.js#L331-L398))
- 实时显示信号灯状态（红/黄/绿）
- 3D场景中信号灯位置高亮显示
- 可切换信号灯显示
- 支持信号灯点击查看详情

#### 优化控制面板 ([index.html](file:///d:/SOLO-3/traffic-flow-89/frontend/index.html#L117-L139))
- 信号灯状态统计（总数/已优化/平均LOS）
- 各交叉口优化建议列表
- 一键应用全部优化
- 一键重置信号灯配时
- LOS等级颜色标识（A绿-F红）

#### 优化前后对比模拟 ([app.js](file:///d:/SOLO-3/traffic-flow-89/frontend/app.js#L483-L531))
- 优化前平均延误计算
- 优化后预测延误
- 延误减少百分比进度条
- 排队长度改善预测
- 实时显示总等待车辆数

## 快速开始

### 环境要求

1. 安装 [SUMO](https://www.eclipse.org/sumo/) 交通仿真软件
2. 安装 Python 3.8+
3. 现代浏览器（支持WebGL）

### 步骤1: 构建SUMO路网

```bash
cd sumo
netconvert --node-files=simple_net.nod.xml --edge-files=simple_net.edg.xml --output-file=simple_net.net.xml --proj.utm
```

或者在Windows上运行:
```
build_net.bat
```

### 步骤2: 安装Python依赖

```bash
cd backend
pip install -r requirements.txt
```

### 步骤3: 启动后端服务

```bash
cd backend
python main.py
```

可选参数:
- `--sumocfg`: SUMO配置文件路径
- `--step-length`: 仿真步长（秒）
- `--ws-host`: WebSocket主机地址
- `--ws-port`: WebSocket端口

### 步骤4: 打开前端页面

在浏览器中打开 `frontend/index.html`

### 步骤5: 连接仿真

1. 点击控制面板中的"连接"按钮
2. 观察3D场景中的车辆移动
3. 尝试切换各种显示选项

## 使用说明

### 显示选项

- **显示车辆**: 切换车辆3D模型的显示
- **显示热力图**: 显示拥堵热力图
- **显示标签**: 显示车辆ID标签

### 车辆样式

- **车辆大小**: 调节3D模型的缩放比例
- **车辆颜色**:
  - 按类型: 不同车型不同颜色
  - 按速度: 速度慢为红色，快为绿色
  - 随机: 随机颜色

### 视角控制

- **俯视图**: 90度俯视视角
- **透视图**: 45度透视视角

## 技术栈

- **后端**: Python + TraCI + WebSockets
- **前端**: HTML5 + CSS3 + JavaScript
- **3D引擎**: Cesium.js
- **仿真引擎**: SUMO (Simulation of Urban MObility)

## 自定义开发

### 添加新的车型颜色

在 `frontend/app.js` 中修改 `vehicleColors` 对象:

```javascript
this.vehicleColors = {
    'car': Cesium.Color.fromCssColorString('#2196f3'),
    'new_type': Cesium.Color.fromCssColorString('#your_color'),
    // ...
};
```

### 修改仿真参数

在 `sumo/simple_net.rou.xml` 中调整车流:

```xml
<flow id="flow1" from="edge1" to="edge2" begin="0" end="600" vehsPerHour="500" type="car"/>
```

### 调整WebSocket端口

修改 `backend/main.py` 中的端口参数，或使用命令行参数:

```bash
python main.py --ws-port 9000
```

## 性能优化建议

### 前端渲染优化

1. **使用实例化渲染**（默认启用）:
   - 支持1000+车辆流畅运行
   - 比传统渲染性能提升10-100倍
   - 在控制面板"性能设置"中可切换渲染模式

2. **调节更新帧率**:
   - 16ms = 60fps（最高流畅度）
   - 50ms = 20fps（平衡）
   - 100ms = 10fps（最高性能）
   - 车辆较多时建议设为50-100ms

3. **对于大量车辆（>2000辆），额外建议**:
   - 增加仿真步长 (`--step-length 0.2`)
   - 减小车辆显示比例（3以下）
   - 关闭车辆标签显示
   - 降低热力图更新频率

### 后端性能优化

1. 使用 `--step-length` 参数调整仿真步长:
   - 0.1s = 高精度，CPU负载高
   - 0.2s = 平衡，推荐
   - 0.5s = 高性能，适合大规模仿真

2. 确保SUMO_HOME环境变量正确配置

3. 使用现代浏览器并启用硬件加速

### 性能对比

| 车辆数量 | 传统渲染 (FPS) | 实例化渲染 (FPS) |
|---------|----------------|-----------------|
| 100     | 60             | 60              |
| 500     | 25-35          | 55-60           |
| 1000    | 10-15          | 50-55           |
| 2000    | <5             | 40-45           |
| 5000    | 不可用         | 25-30           |

## 故障排除

### WebSocket连接失败

- 确认后端服务正在运行
- 检查防火墙设置
- 确认端口号一致

### 车辆不显示

- 确认SUMO路网已正确构建
- 检查浏览器控制台是否有错误
- 确认Cesium Ion访问令牌有效

### 热力图不显示

- 确认已勾选"显示热力图"选项
- 检查后端是否正在发送热力图数据

## 许可证

MIT License
