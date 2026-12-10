import type { Attributes, DmxValue, ParticleOperatorNode, PipelineName } from '../types/pcf'

export type ParamControlType = 'float' | 'int' | 'bool' | 'color' | 'vector3' | 'string' | 'material' | 'enum' | 'childRef'
export interface ParamSpec {
  key: string
  label: string
  description: string
  effectHint: string
  dmxType: DmxValue['type']
  control: ParamControlType
  defaultValue: DmxValue['value']
  min?: number
  max?: number
  step?: number
  unit?: string
  options?: { value: number | string; label: string; hint?: string }[]
  group?: string
}
type Stage = Exclude<PipelineName, 'children'>
export interface OperatorSpec {
  functionName: string
  pipeline: Stage
  label: string
  category: string
  summary: string
  stageHint: string
  params: ParamSpec[]
}
export const PIPELINE_META = {
  emitters: { label: '发射器', englishName: 'Emitters', icon: 'spray-can', stageHint: '先计算本步出生数量，受系统剩余容量限制。' },
  initializers: { label: '初始化器', englishName: 'Initializers', icon: 'sprout', stageHint: '每个新粒子出生时依列表顺序执行一次。' },
  operators: { label: '运算器', englishName: 'Operators', icon: 'activity', stageHint: '每个仿真步按列表顺序更新存活粒子。' },
  forces: { label: '力场', englishName: 'Forces', icon: 'magnet', stageHint: '基础运动积分时累加各力场的加速度。' },
  constraints: { label: '约束', englishName: 'Constraints', icon: 'fence', stageHint: '运动更新后修正粒子位置与速度。' },
  renderers: { label: '渲染器', englishName: 'Renderers', icon: 'layers', stageHint: '读取仿真结果，每个画面绘制精灵、拖尾或光束。' },
  children: { label: '子系统', englishName: 'Children', icon: 'network', stageHint: '到达配置的延时或结束事件后，为子系统单独运行上述管线。' },
} satisfies Record<PipelineName, { label: string; englishName: string; icon: string; stageHint: string }>

function param(key: string, label: string, description: string, effectHint: string,
  value: DmxValue, control: ParamControlType, limits: Partial<ParamSpec> = {}): ParamSpec {
  return { key, label, description, effectHint, dmxType: value.type, defaultValue: value.value, control, ...limits }
}
const f = (k: string, l: string, d: number, desc: string, hint: string, limits: Partial<ParamSpec> = {}) =>
  param(k, l, desc, hint, { type: 'float', value: d }, 'float', limits)
const i = (k: string, l: string, d: number, desc: string, hint: string, limits: Partial<ParamSpec> = {}) =>
  param(k, l, desc, hint, { type: 'int', value: d }, 'int', { step: 1, ...limits })
const b = (k: string, l: string, d: boolean, desc: string, hint: string) =>
  param(k, l, desc, hint, { type: 'bool', value: d }, 'bool')
const v = (k: string, l: string, d: number[], desc: string, hint: string) =>
  param(k, l, desc, hint, { type: 'vector3', value: d }, 'vector3')
const color = (k: string, l: string, desc: string, hint: string) =>
  param(k, l, desc, hint, { type: 'color', value: [255, 255, 255, 255] }, 'color')
const seconds = { min: 0, unit: '秒' }
const fraction = { min: 0, max: 1, step: 0.01 }
const units = { unit: '起源单位' }
const degrees = { unit: '度' }
const cp = () => i('control_point_number', '参考控制点', 0, '指定该模块使用的坐标原点。', '切换编号会把效果移到对应控制点。', { min: 0, max: 7 })
const exponent = (key: string, label: string) => f(key, label, 1, '调整最小与最大值之间的抽样分布。',
  '大于 1 时偏向最小值，小于 1 时偏向最大值，等于 1 时均匀。', { min: 0.01 })
const group = (name: string, specs: ParamSpec[]) => specs.map(p => ({ ...p, group: name }))
export const SYSTEM_PROPERTY_SPECS: ParamSpec[] = [
  ...group('基础容量与生命周期', [
    i('max_particles', '最大粒子数', 1000, '限制该系统同时存活的粒子总数。', '增大可提高峰值密度；满额后新粒子无法出生。', { min: 0 }),
    i('initial_particles', '初始粒子数', 0, '系统启动时立即创建的数量。', '增大可以使第一帧已有粒子，跳过空场。', { min: 0 }),
    i('fallback_max_count', '回退最大数量', 0, '指定回退配置使用的数量限制。', '降低可压缩回退效果的预算，常规预览可能无变化。', { min: 0 }),
    i('group_id', '分组编号', 0, '标识宿主使用的粒子组。', '修改编号会改变逻辑分组，单独播放时通常无外观变化。'),
  ]),
  ...group('默认外观与材质', [
    param('material', '粒子材质路径', '指定 materials 目录下的精灵材质。', '替换路径可改变图案、边缘与混合方式。', { type: 'string', value: 'particle/particle_glow_04' }, 'material'),
    color('color', '默认基础颜色', '定义粒子出生时的颜色和不透明度。', '降低某一通道会减弱对应色光，降低透明通道会变淡。'),
    f('radius', '默认粒子半径', 4, '设定出生时精灵从中心到边缘的距离。', '加倍会使精灵直径加倍。', { min: 0, ...units }),
    f('rotation', '默认初始旋转角', 0, '设定粒子出生时贴图绕中心的角度。', '增大将转动图案，圆对称贴图上变化较弱。', degrees),
    f('rotation_speed', '默认旋转速度', 0, '为旋转运算器提供初始角速度。', '绝对值越大转得越快，改符号会反转方向。', { unit: '度/秒' }),
  ]),
  ...group('视角与裁剪优化', [
    f('cull_radius', '视锥裁剪半径', 0, '从裁剪参考点向外估算可见范围。', '增大半径可使远离中心的粒子更难被提前裁掉。', { min: 0, ...units }),
    f('cull_cost', '裁剪开销权重', 1, '向宿主预算调度器报告相对绘制成本。', '增大将提高估算成本，预算紧张时可能触发裁剪。'),
    i('cull_control_point', '裁剪参考控制点', 0, '选择可见性检测使用的中心点。', '切换到随特效移动的点可减少镜头边缘突然消失。', { min: 0, max: 7 }),
    b('view_model_effect', '第一人称视图特效', false, '标记附着于第一人称武器的效果。', '启用后宿主可使用武器视图的投影与绘制顺序。'),
    b('screen_space_effect', '屏幕空间特效', false, '标记需要屏幕坐标解释的效果。', '开启可让宿主按画面定位，适合覆盖层。'),
  ]),
  ...group('包围盒与排序', [
    v('bounding_box_min', '包围盒最小边界', [-32,-32,-32], '设置相对系统原点的负向边界。', '减小某一分量会沿该轴负方向扩大包围盒。'),
    v('bounding_box_max', '包围盒最大边界', [32,32,32], '设置相对系统原点的正向边界。', '增大某一分量会沿该轴正方向扩大包围盒。'),
    b('batch_particle_systems', '合批渲染', false, '允许宿主合并兼容系统的绘制。', '开启有助于降低绘制调用数，效果依赖材质兼容性。'),
    b('sort_particles', '深度排序', false, '请求按粒子与摄像机的距离绘制。', '开启有助于半透明烟雾正确叠放，粒子多时排序成本上升。'),
  ]),
]

const rate = () => f('emission_rate', '每秒发射数量', 20, '定义发射器的基准出生速率。', '调高会让效果更密集，也更快达到容量上限。', { min: 0, unit: '个/秒' })
const duration = () => f('emission_duration', '发射持续时间', 0, '从开始时刻起计算发射窗口，零表示持续发射。', '正值越大，停止产生新粒子的时刻越晚。', seconds)
const start = () => f('emission_start_time', '发射开始时间', 0, '从系统启动到首次发射的等待时间。', '调大可使多层效果错开出现。', seconds)
const stage = (pipeline: Stage, functionName: string, label: string, category: string, summary: string, params: ParamSpec[]): OperatorSpec =>
  ({ functionName, pipeline, label, category, summary, stageHint: PIPELINE_META[pipeline].stageHint, params })
const field = (key: string, value = 3) => param(key, key.includes('input') ? '输入标量属性' : '目标标量属性', '选择模块读取或写入的逐粒子数值。', '半径影响尺寸，透明度影响明灭，出生时间可按发射先后分配效果。', { type: 'int', value }, 'enum', {
  options: [{value:3,label:'半径'}, {value:4,label:'旋转角'}, {value:5,label:'旋转速度'}, {value:7,label:'透明度'},
      {value:1,label:'寿命'}, {value:8,label:'出生时刻'}, {value:9,label:'主序列编号'}, {value:10,label:'拖尾时长'},
      {value:11,label:'粒子编号'}, {value:12,label:'偏航角'}, {value:13,label:'副序列编号'}, {value:16,label:'副层透明度'}],
})
export const OPERATOR_SPECS: OperatorSpec[] = [
  stage('emitters','emit_continuously','持续发射器','连续生成','在发射窗口中以恒定速率补充新粒子。', [
    rate(), duration(), start(), i('scale_control_point','速率缩放控制点',-1,'使用所选控制点的 X 分量作为速率倍率，负一表示关闭。','提高该控制点的 X 值会增加每秒出生数。',{min:-1,max:7}),
  ]),
  stage('emitters','emit_instantaneously','瞬间爆发发射器','脉冲生成','一次触发一批粒子，可将大爆发分摊到多帧。', [
    i('num_to_emit','爆发数量',32,'设置一次爆发的目标数量上限。','调大使爆发更饱满。',{min:0}),
    i('num_to_emit_minimum','最少爆发数量',-1,'设置随机数量下界，负一使用固定爆发数量。','提高下界会减少粒子较少的爆发。',{min:-1}),
    start(), i('maximum_emission_per_frame','每帧发射上限',-1,'限制每帧消耗的爆发配额，负一表示不限。','较小正值会把爆发拉长到更多帧。',{min:-1}),
  ]),
  stage('emitters','emit_noise','噪波调制发射器','连续生成','让发射密度随连续噪波起伏。', [
    rate(), f('noise_scale','噪波尺度',1,'决定采样噪波的尺度。','增大使密度起伏更紧密。'), duration(), start(),
    f('world_time_scale','时间采样倍速',1,'控制噪波采样点沿时间轴的推进速度。','增大会加快疏密变化，零会冻结时间变化。'),
  ]),
  stage('initializers','Position Within Sphere Random','球体内随机分布','出生位置','从控制点附近的球形区域采样位置，并赋予径向速度。', [
    f('distance_min','内侧距离',0,'设定离球心最近的出生距离。','提高可掏空球心。',units),
    f('distance_max','外侧距离',16,'设定离球心最远的出生距离。','提高可扩大分布范围。',units),
    v('distance_bias','各轴距离偏置',[1,1,1],'分别缩放沿三个轴的径向偏移。','减小 Z 会压扁为盘形，增大 Z 会拉长。'),
    f('speed_min','最小径向速度',0,'设定沿出生方向飞出的速度下限。','提高会减少留在中心的慢粒子。'),
    f('speed_max','最大径向速度',0,'设定沿出生方向飞出的速度上限。','提高可让最快的一批飞得更远。'),
    v('speed_in_local_coordinate_system_min','局部速度下界',[0,0,0],'给局部三轴附加速度划定下界。','减小某分量允许更多粒子向该轴负方向移动。'),
    v('speed_in_local_coordinate_system_max','局部速度上界',[0,0,0],'给局部三轴附加速度划定上界。','提高 Z 分量可增加向上的初始冲量。'), cp(),
  ]),
  stage('initializers','Position Within Box Random','盒体内随机分布','出生位置','在相对控制点的长方体内均匀取点。', [
    v('min','盒体最小角',[-8,-8,-8],'规定每个轴的最低坐标。','减小任一分量会向该轴负向扩展发射区。'),
    v('max','盒体最大角',[8,8,8],'规定每个轴的最高坐标。','增大任一分量会向该轴正向扩展发射区。'),cp(),
  ]),
  stage('initializers','Position Along Ring','环形分布','出生位置','沿控制点周围的水平圆环安排出生位置。', [
    f('initial_radius','圆环半径',24,'指定环中心线到控制点的距离。','增大会扩大光环直径。',units),
    f('thickness','环带厚度',0,'允许在理想圆周附近产生径向偏移。','增大可把细线变为宽环带。',units),
    b('even_distribution','均匀排布',false,'控制相邻粒子在圆周上的角度分配。','启用可减少局部扎堆，关闭产生随机簇。'), cp(),
  ]),
  stage('initializers','Lifetime Random','随机生命周期','寿命','给新粒子分配可供衰减运算器使用的寿命。', [
    f('lifetime_min','最短寿命',1,'限定最早到期的时间。','调高可减少一闪即逝的粒子。',seconds),
    f('lifetime_max','最长寿命',2,'限定最晚到期的时间。','调高会延长长寿粒子的飞行距离。',seconds),exponent('lifetime_random_exponent','寿命随机指数'),
  ]),
  stage('initializers','Radius Random','随机初始半径','外观','为新粒子分配不同尺寸。', [
    f('radius_min','最小半径',2,'限定新粒子最小尺寸。','提高会使小颗粒也显得饱满。',units),
    f('radius_max','最大半径',5,'限定新粒子最大尺寸。','提高会产生更多尺寸对比。',units),exponent('radius_random_exponent','半径随机指数'),
  ]),
  stage('initializers','Color Random','随机初始颜色','外观','在两端颜色之间为每个新粒子挑选颜色。', [
    color('color1','起始色','设定随机渐变的一端。','改变色相会影响靠近这一端的粒子。'),
    color('color2','终止色','设定随机渐变的另一端。','与起始色差异越大，粒子间颜色变化越明显。'),
    f('tint_perc','环境染色比例',0,'控制采样环境颜色对初始颜色的影响。','调高会加重环境色影响，效果依赖宿主提供的光照。',fraction),
  ]),
  stage('initializers','Alpha Random','随机初始透明度','外观','在字节范围内随机分配初始不透明度。', [
    i('alpha_min','最低不透明度',255,'设定初始不透明度的下限。','减小可使部分粒子更淡。',{min:0,max:255}),
    i('alpha_max','最高不透明度',255,'设定初始不透明度的上限。','减小可使整层更通透。',{min:0,max:255}), exponent('alpha_random_exponent','透明度随机指数'),
  ]),
  stage('initializers','Rotation Random','随机初始旋转','朝向','以基准角加上随机偏移作为出生朝向。', [
    f('rotation_initial','基准角',0,'设定随机偏移前的统一角度。','增大会同步旋转整批图案。',degrees),
    f('rotation_offset_min','最小角偏移',0,'设置随机角偏移下界。','减小能向反方向扩展角度分布。',degrees),
    f('rotation_offset_max','最大角偏移',360,'设置随机角偏移上界。','增大可减少图案朝向重复感。',degrees),
  ]),
  stage('initializers','Rotation Speed Random','随机自转角速度','朝向','为每个粒子设定基础角速度与随机增量。', [
    f('rotation_speed_constant','固定角速度',0,'给所有粒子添加相同的转速。','绝对值越大转得越快。'),
    f('rotation_speed_random_min','随机转速下界',0,'规定附加角速度的下限。','负值允许粒子反向旋转。'),
    f('rotation_speed_random_max','随机转速上界',30,'规定附加角速度的上限。','调高会产生更快的自转。'),
    b('rotation_random_flip','随机反转',false,'出生时随机改变自转符号。','打开后同一群粒子可以朝相反方向旋转。'),
  ]),
  stage('initializers','Velocity Random','随机初速度','速度','独立采样各轴速度，形成定向喷射或弥散。', [
    v('velocity_min','速度下界',[0,0,0],'设定局部三轴初速度的最小分量。','提高 Z 下界能让最慢的粒子也向上喷出。'),
    v('velocity_max','速度上界',[0,0,32],'设定局部三轴初速度的最大分量。','提高横向范围会使喷流更宽。'),cp(),
  ]),
  stage('initializers','Velocity Noise','噪波初速度','速度','用出生地点和时间采样平滑噪波，相关粒子具有相近速度。', [
    v('output_min','输出速度下界',[-8,-8,0],'指定噪波低端对应的各轴速度。','降低分量可形成反向流动。'),
    v('output_max','输出速度上界',[8,8,16],'指定噪波高端对应的各轴速度。','提高会扩大对应方向的速度幅度。'),
    f('noise_scale','时间噪波尺度',1,'控制连续出生粒子采样噪波的时间跨度。','增大使喷流方向随时间更快变化。'),
    f('noise_coordinate_scale','空间采样尺度',0.1,'将出生坐标缩放到噪波场。','增大使相邻区域之间的速度差异更明显。'),
  ]),
  stage('initializers','Sequence Random','随机贴图序列帧','动画','为新粒子选择起始序列索引。', [
    i('sequence_min','最小序号',0,'定义可选最低索引，从零开始。','提高可跳过图集前面的图案。',{min:0}),
    i('sequence_max','最大序号',0,'定义可选最高索引。','提高可混用更多图案，需配合图集布局。',{min:0}),
  ]),
  stage('initializers','Trail Length Random','随机拖尾时长','拖尾','指定拖尾覆盖的运动时间。', [
    f('length_min','最短拖尾时长',0.05,'指定拖尾采样时间的下限。','调高后最短的尾迹也会延长。',seconds),
    f('length_max','最长拖尾时长',0.2,'指定拖尾采样时间的上限。','调高可让快速粒子留下更长尾迹。',seconds),
  ]),
  stage('operators','Movement Basic','基础物理运动','运动','合计重力与力场，推进速度与位置，再求解约束。', [
    v('gravity','重力加速度',[0,0,0],'使用起源世界轴，Z 正向朝上。','更负的 Z 会让粒子更快落下，正值会向上加速。'),
    f('drag','空气阻力',0,'运动中持续衰减速度。','增大使飞行距离缩短，喷流更快停滞。',{min:0}),
    i('max_constraint_passes','最大约束迭代数',1,'设置一次运动更新允许的约束求解遍数。','调高可减少多个约束争抢位置时的误差，也会增加计算量。',{min:0}),
  ]),
  stage('operators','Alpha Fade and Decay','淡入淡出与到期消亡','生命周期','依寿命比例控制入场、稳定、退场，到期回收粒子。', [
    f('start_fade_in_time','开始淡入时刻',0,'指定淡入开始时的寿命比例。','调高会延长粒子保持初始透明度的时间。',fraction),
    f('end_fade_in_time','完成淡入时刻',0.2,'指定恢复出生不透明度的寿命比例。','调高会拉长淡入。',fraction),
    f('start_fade_out_time','开始淡出时刻',0.7,'指定开始向结束不透明度过渡的寿命比例。','降低可使粒子提早隐去。',fraction),
    f('end_fade_out_time','完成淡出时刻',1,'指定达到结束不透明度的寿命比例。','降低会让淡出提前完成。',fraction),
    f('start_alpha','淡入起始透明系数',0,'设定刚出生时的不透明度相对系数。','提高使粒子出现时更明显。',fraction),
    f('end_alpha','淡出终止透明系数',0,'设定临近消亡时的不透明度相对系数。','提高使粒子消失前仍有残影。',fraction),
  ]),
  stage('operators','Alpha Fade In Random','随机淡入','透明度','让不同粒子用不同时间从透明变清晰。', [
    f('fade_in_time_min','最短淡入比例',0.05,'定义淡入时间占寿命比值的下界。','调高会减少迅速显现的粒子。',fraction),
    f('fade_in_time_max','最长淡入比例',0.25,'定义淡入时间占寿命比值的上界。','调高可形成更缓慢的显影。',fraction),exponent('fade_in_time_exponent','淡入分布指数'),
  ]),
  stage('operators','Alpha Fade Out Random','随机淡出','透明度','在生命末段使用逐粒子随机的淡出时长。', [
    f('fade_out_time_min','最短淡出比例',0.1,'指定退场过渡所占寿命比值的下界。','调高会减少突然减淡的粒子。',fraction),
    f('fade_out_time_max','最长淡出比例',0.4,'指定退场过渡所占寿命比值的上界。','调高使部分粒子更早开始消隐。',fraction),exponent('fade_out_time_exponent','淡出分布指数'),
  ]),
  stage('operators','Lifespan Decay','生命周期到期销毁','生命周期','当年龄达到初始化的寿命时销毁粒子，释放容量。', []),
  stage('operators','Radius Scale','半径随生命缩放','尺寸','在指定寿命区间内将出生半径乘以插值系数。', [
    f('start_time','缩放开始时刻',0,'指定开始变化时的寿命比例。','调高会让起始尺寸保持更久。',fraction),
    f('end_time','缩放结束时刻',1,'指定达到最终尺寸时的寿命比例。','调低会使变化更快完成。',fraction),
    f('radius_start_scale','起始半径倍率',1,'定义过渡起点相对出生半径的比例。','调高使起点尺寸更大。',{min:0}),
    f('radius_end_scale','结束半径倍率',2,'定义过渡终点相对出生半径的比例。','大于起始倍率时膨胀，小于时收缩。',{min:0}),
    f('scale_bias','缩放曲线偏置',0.5,'调整缩放在过渡早期与晚期的进展。','大于 0.5 时较早接近目标倍率，小于 0.5 时变化集中在末段。',fraction),
  ]),
  stage('operators','Color Fade','颜色随生命渐变','颜色','沿寿命把出生色过渡到指定目标色。', [
    color('color_fade','目标颜色','指定渐变终点的色彩。','选择冷色会使末段偏冷，选择暗色会使末段变暗。'),
    f('fade_start_time','渐变开始时刻',0,'指定开始离开出生色时的寿命比例。','调高会使出生色保持更久。',fraction),
    f('fade_end_time','渐变完成时刻',1,'指定到达目标色时的寿命比例。','调低可让颜色变化更快完成。',fraction),
    b('ease_in_and_out','平滑渐入渐出',false,'在插值两端降低变色速率。','启用后两端颜色停留更久，中段过渡更集中。'),
  ]),
  stage('operators','Rotation Basic','基础旋转推进','旋转','每个仿真步按当前角速度累积滚转角。', []),
  stage('operators','Rotation Spin Roll','持续滚转','旋转','沿粒子观察方向持续转动图案。', [
    f('spin_rate_degrees','滚转角速度',45,'设置滚转的每秒角度。','绝对值越大滚转越快，改变符号会反转。',{unit:'度/秒'}),
    f('spin_rate_min','最低滚转速度',0,'设置衰减后保留的最低转速。','提高会使粒子晚期仍有明显旋转。',{unit:'度/秒'}),
  ]),
  stage('operators','Oscillate Scalar','标量周期振荡','属性调制','用周期信号改变尺寸、透明度或其他标量。', [
    field('oscillation_field'),
    f('oscillation_rate_min','最小变化速率',0.5,'指定抽样变化速率的下界。','降低可让部分粒子的起伏更轻微。'),
    f('oscillation_rate_max','最大变化速率',1,'指定抽样变化速率的上界。','提高会形成更强烈的属性起伏。'),
    f('oscillation_frequency_min','最低频率',1,'指定最慢的周期振荡频率。','提高可减少缓慢闪烁。'),
    f('oscillation_frequency_max','最高频率',2,'指定最快的周期振荡频率。','提高可加入更细密的颤动。'),
    b('proportional_op','按寿命比例计算',true,'选择归一化寿命或实际时间驱动振荡。','开启后长寿粒子的一个周期在画面中持续更久。'),
  ]),
  stage('operators','Noise','噪波动态扰动','属性调制','让目标标量随平滑噪波发生不规则变化。', [
    field('output_field'),
    f('output_minimum','最小输出',0,'指定噪波低端对应的属性值。','降低会加深波谷。'),
    f('output_maximum','最大输出',1,'指定噪波高端对应的属性值。','提高会抬高波峰。'),
    f('noise_scale','噪波采样尺度',1,'控制采样坐标在噪波场中的尺度。','增大会缩短扰动的变化间隔。'),
    b('additive','叠加到属性',false,'选择叠加扰动或以噪波输出覆盖目标。','开启可叠在原有变化上，关闭后由噪波决定属性值。'),
  ]),
  stage('operators','Movement Lock to Control Point','跟随控制点','运动','将控制点位移的一部分传递给已经出生的粒子。', [
    cp(), f('lock_fraction_start','出生跟随比例',1,'指定新粒子继承控制点位移的比例。','提高使新生粒子更紧密地跟随控制点，设为零时自由运动。',fraction),
    f('lock_fraction_end','晚期跟随比例',1,'指定生命末段继承控制点位移的比例。','调低会让旧粒子逐渐留在世界空间，形成拖尾。',fraction),
  ]),
  stage('operators','Sequence','序列帧循环播放','动画','沿时间推进图集的当前帧。', [
    f('sequence_rate','序列推进速率',12,'设置每秒推进的帧数。','增大会加快图案切换，零可定格。',{unit:'帧/秒'}),
  ]),
  stage('forces','Random Force','随机湍流力场','加速度','沿三个世界轴施加范围内的随机力。', [
    v('min_force','力的下界',[-8,-8,-8],'指定三轴随机加速度的最小分量。','降低会增强相应轴负向的偏折。'),
    v('max_force','力的上界',[8,8,8],'指定三轴随机加速度的最大分量。','提高会增强相应轴正向的偏折。'),
  ]),
  stage('forces','Pull Towards Control Point','控制点吸引或排斥','加速度','根据粒子与控制点的距离施加径向力。', [
    f('amount_of_force','径向力强度',50,'定义沿控制点方向的加速度强度。','正值将粒子吸向中心，负值使其散开。'),
    f('falloff_power','距离衰减指数',0,'设置作用力随距离衰减的幂次。','调高会减弱对远处粒子的影响。'),cp(),
  ]),
  stage('forces','Twist Around Axis','绕轴涡旋力场','加速度','围绕指定轴施加切向力，弯曲运动轨迹。', [
    f('amount_of_force','切向力强度',50,'定义绕轴加速的大小与方向。','绝对值越大卷曲越强，负值反转旋向。'),
    v('twist_axis','旋转轴方向',[0,0,1],'指定涡旋中心轴。','使用 Z 轴形成水平涡旋，改为水平轴会使涡旋侧倾。'),
    b('object_local_space','使用局部坐标',false,'决定轴向随参考对象旋转还是固定在世界空间。','开启后旋转控制点会改变涡旋朝向。'),
  ]),
  stage('constraints','Prevent passing through static world','静态世界碰撞','位置约束','粒子遇到静态表面时反弹、滑动或消亡；预览使用水平地面。', [
    f('bounce_amount','反弹系数',0.5,'定义碰撞后保留的法向速度比例。','零会贴地，接近一时反弹高度更高。',fraction),
    f('slide_amount','滑动系数',0.8,'定义碰撞后保留的切向速度比例。','调高后粒子沿地面滑行更远。',fraction),
    f('radius_scale','碰撞半径倍率',1,'使用视觉半径的一部分估算接触点。','增大会使粒子中心在更高处接触地面。',{min:0}),
    b('kill_particle','接触即销毁',false,'决定碰撞时立即回收还是继续运动。','开启后撞地粒子会消失，适合雨点落地。'),
    f('plane_z','预览地面高度',0,'指定水平碰撞面的起源 Z 坐标。','调高会抬升反弹平面。',units),
  ]),
  stage('constraints','Constrain distance to control point','限制到控制点距离','位置约束','将粒子限制在控制点周围的球壳内。', [
    f('minimum_distance','最小距离',0,'限制粒子靠近控制点的程度。','调高可形成中空区域。',units),
    f('maximum_distance','最大距离',64,'限制粒子能够到达的最远距离。','降低会缩小活动范围。',units),cp(),
  ]),
  stage('renderers','render_animated_sprites','动画公告牌精灵','精灵','把每个粒子画为带有图集、颜色与旋转的贴图四边形。', [
    f('animation_rate','动画播放速率',0,'指定图集主序列的推进速率。','增大会加快图集动画，零可保持起始帧。',{unit:'帧/秒'}),
    param('orientation_type','朝向方式','选择精灵所在平面或对齐方向。','轴向模式让火焰保持直立，地面模式可绘制冲击波，法线模式随表面旋转。',{type:'int',value:0},'enum',{
      options:[{value:0,label:'面向镜头'},{value:1,label:'绕世界 Z 轴面向镜头'},{value:2,label:'水平贴地'},{value:3,label:'对齐粒子法线'}]}),
    param('blend_mode','混合方式','决定粒子颜色如何与背景叠加。','普通混合能遮住背景，加法混合会让重叠区域变亮。',{type:'int',value:-1},'enum',{
      options:[{value:-1,label:'读取材质设置'},{value:0,label:'普通透明混合'},{value:1,label:'加法发光'}]}),
    b('animation_fit_lifetime','按寿命播放整段',false,'将所选序列的完整时长映射到粒子寿命。','开启后长寿粒子的动画变慢，到期时恰好播完。'),
    b('use animation rate as FPS','速率按每秒帧数',false,'决定播放速率以帧数计还是相对材质序列速度缩放。','开启后可直接指定固定帧速率。'),
    f('overbright_factor','过亮倍率',1,'缩放粒子贴图颜色亮度。','超过一可强化高亮效果。',{min:0}),
    f('add_self_amount','自身加亮量',0,'向已混合颜色额外叠加自身亮色。','提高后明亮细节与叠加发光更明显。',{min:0}),
    i('sequence_cols','图集列数',1,'指定贴图水平方向的帧格数。','增大会让单帧取样区域变窄，应与原图布局一致。',{min:1}),
    i('sequence_rows','图集行数',1,'指定贴图垂直方向的帧格数。','增大会让单帧取样区域变矮，应与原图布局一致。',{min:1}),
    f('second_sequence_animation_rate','副序列动画速率',0,'设置第二组动画序列的推进速率。','提高会使副序列变化更快，单序列材质不显现该层。',{unit:'帧/秒'}),
  ]),
  stage('renderers','render_sprite_trail','速度拉伸拖尾','拖尾','将贴图沿粒子运动方向拉长，形成带状尾迹。', [
    f('max_length','拖尾最大长度',128,'限制速度伸长后的最大尺寸。','提高可让高速粒子拖出更长尾迹。',units),
    f('min_length','拖尾最小长度',0,'指定速度很低时保留的长度。','提高可使慢粒子也有明显尾迹。',units),
    f('length_fade_in_time','拖尾展开时长',0,'规定从出生到完整拖尾长度的时间。','增大会减慢尾迹展开。',seconds),
    f('constrain_radius_to_length_ratio','半径与长度比上限',1,'根据尾迹长度限制其横向半径。','降低会使短尾更纤细。',{min:0}),
  ]),
  stage('renderers','render_rope','连续光束与绳索','条带','依粒子顺序连接相邻采样点，绘制连续贴图条带。', [
    f('radius_scale','条带宽度倍率',1,'将粒子半径换算为条带半宽。','增大会让整束光更粗。',{min:0}),
    i('subdivision_count','段间细分数',1,'规定相邻采样点间的网格分段。','调高可改善弯曲条带的平滑度，也会增加顶点数。',{min:1}),
    f('texture_scroll_rate','贴图滚动速度',0,'沿绳索方向推进纹理坐标。','增大使纹理流动更快，负值反向。'),
    f('texture_scale','贴图重复倍率',1,'设置沿绳索长度的纹理坐标缩放。','增大让花纹重复更密集。'),
  ]),
  stage('renderers','render_screen_velocity_rotate','速度方向对齐精灵','精灵','将运动方向投影到屏幕，旋转精灵以跟随轨迹。', [
    f('forward_angle','前向角度修正',0,'补偿原图正面与速度方向的夹角。','调节可使箭头尖端准确指向飞行方向。',degrees),
    f('rotate_rate','旋转跟随速率',1,'控制图案追随速度方向的快慢。','增大会让图案更快转向新轨迹。'),
  ]),
]

// Additional native keys encountered in loose/VPK PCFs.
specsOfOriginal('Position Within Sphere Random').push(
  v('distance_bias_absolute_value','按轴取径向绝对值',[0,0,0],'将指定轴的分布折向正侧。','把 Z 设为一可限定到上半球。'),
  b('bias in local system','局部坐标偏置',false,'以控制点的朝向解释偏置。','开启后分布会跟着控制点旋转。'),exponent('speed_random_exponent','径向速度指数'))
specsOfOriginal('Position Within Box Random').push(b('use local space','局部盒体',false,'跟随控制点朝向变换盒体。','开启后旋转控制点会转动出生区域。'))
specsOfOriginal('Velocity Noise').push(cp(),b('Apply Velocity in Local Space (0/1)','使用局部速度',false,'以参考控制点坐标系解释采样速度。','开启后噪波流向跟随控制点。'),
  v('Absolute Value','各轴取绝对值',[0,0,0],'折叠指定分量的负噪波。','开启单轴可改变该轴速度分布。'),v('Invert Abs Value','各轴反转绝对值',[0,0,0],'颠倒指定轴折叠后的噪波。','开启后高低速区域互换。'),
  v('Spatial Coordinate Offset','采样原点偏移',[0,0,0],'平移采样位置。','改动后相同位置会获得另一组速度。'),f('Time Coordinate Offset','时间采样偏移',0,'平移噪波的时间相位。','提高可提前进入后续流动阶段。'))
for (const name of ['Alpha Fade In Random','Alpha Fade Out Random'])
  specsOfOriginal(name).push(b('proportional 0/1','时长采用寿命比例',true,'选择归一化寿命或实际秒数。','关闭后长寿与短寿粒子以相同秒数淡变。'))
specsOfOriginal('Alpha Fade Out Random').push(b('ease in and out','平滑淡出',false,'柔化曲线的两端。','开启后透明度变化在中段最快。'),
  f('fade bias','淡出偏置',0.5,'决定透明度曲线的重心。','调高可改变消失阶段的陡峭程度。',fraction))
specsOfOriginal('Radius Scale').push(b('ease_in_and_out','平滑半径过渡',false,'柔化缩放的起止速度。','开启后半径变化更柔和。'))
specsOfOriginal('Rotation Spin Roll').push(f('spin_stop_time','滚转停止比例',0,'指定开始衰减到最低转速的寿命终点。','零保持初始速度，调高延长减速时间。',fraction))
specsOfOriginal('Movement Lock to Control Point').push(...['start','end'].flatMap((prefix,j)=>[
  f(prefix+'_fadeout_min',j?'结束释放下界':'开始释放下界',1,'按归一化寿命抽取每粒子的跟随释放窗口。','增大使粒子跟随更久。',fraction),
  f(prefix+'_fadeout_max',j?'结束释放上界':'开始释放上界',1,'限定随机跟随窗口另一端。','降低可让粒子更早脱离。',fraction),
  exponent(prefix+'_fadeout_exponent','释放随机指数'),
]),f('distance fade range','距离释放范围',0,'越远离控制点，跟随强度越低。','零关闭距离衰减，增大可扩大跟随范围。'))
function specsOfOriginal(name:string) { return OPERATOR_SPECS.find(spec=>spec.functionName===name)!.params }
const sourceVisibility = [
  i('Visibility Proxy Input Control Point Number','可见性探针控制点',-1,'指定用于引擎遮挡检测的探针位置，负数关闭。','切换控制点会移动检测中心。'),
  f('Visibility Proxy Radius','可见性探针半径',1,'设置测试可见度的球面范围。','调高可减少遮挡边缘的突然切换。'),
  ...[['input','可见比例',0,1],['input dot','朝向点积',0,0],['input distance','观察距离',0,0],['Alpha Scale','透明倍率',0,1],['Radius Scale','半径倍率',1,1]].flatMap(([key,label,lo,hi])=>[
    f('Visibility '+key+' minimum',label+'下界',Number(lo),'指定可见度映射低端的'+label+'。','调高会抬升对应端点。'),
    f('Visibility '+key+' maximum',label+'上界',Number(hi),'指定可见度映射高端的'+label+'。','拉大上下界差异将增强可见度变化。'),
  ]),
  f('Visibility Camera Depth Bias','深度采样偏移',0,'沿观察方向微调遮挡检测深度。','增加可改变贴近几何表面的可见性。'),
]
specsOfOriginal('render_animated_sprites').push(...sourceVisibility,
  i('orientation control point','朝向控制点',-1,'为基于控制点的取向模式指定方向来源。','切换编号会使用另一控制点的坐标基。'))
specsOfOriginal('render_sprite_trail').push(...sourceVisibility,
  f('animation rate','拖尾动画速率',0.1,'指定拖尾材质的序列时间倍率。','提高会加快尾迹上的图案变化。'))
specsOfOriginal('render_rope').push(f('texel_size','纹素尺寸',1,'规定绳索每个纹素对应的世界距离。','提高后纹理沿绳长拉伸。',{min:0.001}))
specsOfOriginal('Position Within Sphere Random').push(
  i('create in model','在模型内创建',0,'启用时由游戏模型几何补充取样约束。','打开后游戏会约束出生位置，预览取决于可用模型几何。'),
  b('randomly distribute to highest supplied Control Point','分散到多控制点',false,'在起始点到已提供最高控制点之间挑选中心。','开启后多点效果可覆盖多个发射位置。'),
  f('randomly distribution growth time','多点展开时长',0,'控制多久扩大到全部已提供控制点。','增大会延迟外层点开始发射的时刻。'),
  i('scale cp (distance/speed/local speed)','距离及速度缩放点',-1,'用控制点 XYZ 分别调制距离、径向速度及局部速度。','负数关闭，选择后可通过移动点实时放大喷流。'))
for (const name of ['emit_instantaneously','emit_continuously']) specsOfOriginal(name).push(
  ...(name==='emit_instantaneously'?[i('emission count scale control point','数量倍率控制点',-1,'选取控制点坐标作为爆发数量的倍率。','增大其指定轴的坐标将增加出生数量。')]:[]),
  i('emission count scale control point field','数量倍率轴',0,'选取用于调制出生数量的 X、Y 或 Z 分量。','切换轴可用不同方向运动控制密度。',{min:0,max:2}))
specsOfOriginal('emit_continuously').push(
  i('scale emission to used control points','按活动控制点数缩放',0,'选择是否根据参与的控制点数量调整发射。','开启后添加控制点会提高密度。'),
  b('use parent particles for emission scaling','以父粒子数缩放',false,'将父系统存活粒子数用作发射倍率。','开启后父系统衰减会同步减少子效果。'))
specsOfOriginal('Rotation Random').push(exponent('rotation_random_exponent','角度随机指数'),
  b('randomly_flip_direction','随机翻转角度',false,'随机改变初始角偏移的符号。','开启后顺时针与逆时针取向混合出现。'))
specsOfOriginal('Trail Length Random').push(exponent('length_random_exponent','拖尾长度随机指数'))
specsOfOriginal('Sequence Random').push(b('shuffle','打乱序列',false,'每轮先打散可选序列顺序。','开启后同一轮内减少重复。'),
  b('linear','顺序选择序列',false,'按出生顺序循环分配序列号。','开启后图案按固定顺序交替。'))
specsOfOriginal('Color Fade').push(i('output field','输出向量属性',6,'选择颜色渐变写入的向量属性，六表示 RGB。','选用颜色后粒子将渐变到目标色。'))
specsOfOriginal('Color Random').push(i('tint control point','采光控制点',0,'决定环境色采样位置。','切换可让不同粒子群采用不同照明。'),
  color('tint clamp min','采光颜色下限','指定环境染色下界。','调高使暗部保留更多色彩。'),
  color('tint clamp max','采光颜色上限','指定环境染色上界。','调低可避免染色过亮。'),
  f('tint update movement threshold','采光移动阈值',32,'控制原生场景光照采样何时更新。','提高后小幅移动不再重新采样。'),
  i('tint blend mode','染色混合方式',0,'选择原始随机色与环境采样色的组合方式。','切换会改变环境光对粒子的影响。'),
  f('light amplification amount','采光放大倍率',1,'放大采样的光照强度。','提高可使染色更亮。'),
  i('output field','输出向量属性',6,'选择出生颜色写入的向量属性。','通常选择六将随机色用于粒子外观。'))
specsOfOriginal('Color Random').find(s=>s.key==='tint clamp min')!.defaultValue=[0,0,0,0]
specsOfOriginal('Movement Lock to Control Point').push(b('lock rotation','继承控制点旋转',false,'控制点转动时同步转动相对位置。','开启后粒子既平移也绕控制点旋转。'))
specsOfOriginal('Constrain distance to control point').push(b('global center point','使用世界中心',false,'将中心偏移解释为固定的世界位置。','开启后中心不随控制点平移。'),
  v('offset of center','中心偏移',[0,0,0],'指定球壳中心相对位置。','调整可将约束范围移动到粒子群一侧。'))
specsOfOriginal('Prevent passing through static world').push(
  param('collision group','碰撞组','选择原生追踪使用的碰撞过滤组。','切换组会影响游戏内命中对象。',{type:'string',value:'NONE'},'string'),
  b('brush only','仅刷子几何',false,'限制引擎射线与地图刷子交互。','开启后非刷子障碍被忽略。'),
  i('collision mode','碰撞模式',0,'设置引擎采用的追踪与缓存策略。','切换可改变原生开销与精度。'),
  v('control point offset for fast collisions','快速碰撞采样偏移',[0,0,0],'移动原生快速碰撞采样位置。','调节可让采样区域覆盖不同地形。'),
  f('control point movement distance tolerance','缓存更新距离',5,'控制移动多远后重建快速碰撞缓存。','调高可降低更新频率。'),
  f('trace accuracy tolerance','追踪精度容差',24,'设定原生射线缓存可接受的近似误差。','降低会提高原生精度与开销。'))
specsOfOriginal('Oscillate Scalar').push(
  b('start/end proportional','窗口按寿命比例',true,'决定起止窗口单位为秒或寿命比例。','关闭后所有粒子的作用时长以秒计。'),
  ...['start time min','start time max','end time min','end time max'].map((key,j)=>f(key,['起始时刻下界','起始时刻上界','结束时刻下界','结束时刻上界'][j],j<2?0:1,'规定随机作用窗口的边界。','调高会推迟窗口边界。')),
  f('oscillation multiplier','振荡相位倍率',2,'缩放振荡频率。','增大使波动更密集。'),f('oscillation start phase','初始相位',0.5,'设定振荡的起始状态。','调整会改变最初的变化方向。'))
const universalControls = [
  param('functionName','起源函数名','标识引擎实际调用的粒子函数。','修改后会改变执行逻辑，拼写需与引擎注册名一致。',{type:'string',value:''},'string'),
  b('m_bDisableOperator','禁用模块',false,'临时跳过这个模块。','开启后该模块的效果会从管线中移除。'),
  param('child','引用的子系统','保存目标粒子系统的元素引用。','更换引用会启动另一套粒子管线。',{type:'element',value:null},'childRef'),
  f('delay','子系统启动延时',0,'指定触发子系统后等待的时间。','调高使次级效果更晚出现。',seconds),
  b('m_bDisableChild','禁用子系统',false,'决定是否跳过子系统。','开启后该分支不再启动。'),
  b('m_bEndCap','结束阶段子系统',false,'将子系统挂接到父系统的结束阶段。','开启可在主发射结束时追加消散效果。'),
]
const operatorEnvelope = group('运算器作用时间', [
  f('operator_start_fadein','开始增强时刻',0,'设定运算器强度开始从零上升的系统时间。','调高可推迟该运算器参与仿真的时刻。',seconds),
  f('operator_end_fadein','完全生效时刻',0,'设定达到完整运算强度的系统时间。','拉大发起与完成之间的间隔可使生效更平缓。',seconds),
  f('operator_start_fadeout','开始减弱时刻',0,'设定运算器开始减弱的系统时间。','与结束减弱同时为零时保持作用；设置正值可安排退场。',seconds),
  f('operator_end_fadeout','停止生效时刻',0,'设定运算强度降至零的系统时间。','推迟结束时刻可延长退场过渡。',seconds),
  f('operator_fade_oscillate','强度循环周期',0,'设置运算器增强与减弱包络的重复周期。','零表示不重复，正值越小则重复得越快。',seconds),
])
const specsOf = (name: string) => OPERATOR_SPECS.find(spec => spec.functionName === name)!.params
const cpNumber = (key: string, label: string, value=0) =>
  i(key,label,value,'选取此功能使用的控制点编号。','切换编号将采用另一控制点的位置、速度或方向。',{min:0,max:7})
const remapRange = [
  f('input minimum','输入下界',0,'输入达到此值时取输出下界。','与输入上界拉远会减缓过渡。'),
  f('input maximum','输入上界',1,'输入达到此值时取输出上界。','降低使较小的输入也能取得最大输出。'),
  field('output field'),f('output minimum','输出起点',0,'输入下界对应的属性值。','调高会抬升过渡起点。'),
  f('output maximum','输出终点',1,'输入上界对应的属性值。','低于输出起点可产生反向变化。'),
  b('output is scalar of initial random range','乘以初始属性',false,'将输出作为出生属性的倍率。','开启可保留单粒子随机差异。'),
  b('only active within specified input range','只处理区间内输入',false,'区间之外保留属性原值。','关闭后区间外会钳制到端点值。'),
]
const emitterWindow = [
  f('emitter lifetime start time (seconds)','生效开始时刻',-1,'只初始化发射器到达此时间后出生的粒子。','提高会延迟作用，负数取消起始限制。'),
  f('emitter lifetime end time (seconds)','生效结束时刻',-1,'限定可处理的最后出生时间。','降低会提前停止修改，负数取消结束限制。'),
]
const noiseCoords = [
  f('time noise coordinate scale','时间噪波尺度',1,'决定时间采样频率。','增大使先后出生的粒子差异更快变化。'),
  f('spatial noise coordinate scale','空间噪波尺度',1,'按世界空间坐标采样噪波。','增大使相邻位置的输出差异更明显。'),
  f('time coordinate offset','时间偏移',0,'平移噪波的时间采样点。','变化会切换流动相位。'),
  v('spatial coordinate offset','空间偏移',[0,0,0],'移动噪波场的采样原点。','平移可换用另一片纹理状分布。'),
  b('absolute value','取绝对值',false,'把负半周噪波折回正值。','开启后低谷聚集在过零附近。'),
  b('invert absolute value','反转绝对值',false,'反转折叠后噪波的高低。','开启后低谷与峰值交换。'),
]
const lerpParams = [
  field('output field'),f('value to lerp to','目标数值',1,'设置插值结束时的属性值。','提高使终点属性值增大。'),
  f('start time','插值起点',0,'指定开始变化的归一化寿命。','调高会延后变化。',fraction),
  f('end time','插值终点',1,'指定结束变化的归一化寿命。','调低会加速抵达目标。',fraction),
]
const pathParams = [
  cpNumber('start control point number','路径起点'),cpNumber('end control point number','路径终点',1),
  f('maximum distance','随机散布半径',0,'在曲线采样点周围增加位置散布。','增加会形成更粗的粒子束。'),
  f('bulge','弯曲偏移',0,'指定中间控制位置的横向偏移量。','提高绝对值会让路径拱起。'),
  f('mid point position','中间点位置',0.5,'选择曲线中间控制点沿轴线的比例。','调高会把弯曲处推向终点。',fraction),
  i('bulge control 0=random 1=orientation of start pnt 2=orientation of end point','弯曲方向来源',0,'选择随机、起点或终点朝向。','使用控制点朝向可维持稳定曲线。',{min:0,max:2}),
]
const lightParams = [1,2,3,4].flatMap(n=>{
  const key='Light '+n+' ', label='光源'+n
  return [
    cpNumber(key+'Control Point',label+'控制点'),v(key+'Control Point Offset',label+'位置偏移',[0,0,0],'相对控制点移动光源。','改变偏移将移动高亮区域。'),
    i(key+'Type 0=Point 1=Spot',label+'类型',0,'选择点光源或聚光灯。','切换聚光灯后只照亮光锥覆盖的粒子。',{min:0,max:1}),
    color(key+'Color',label+'颜色','设置照明的颜色与强度。','调低通道会减弱对应色光。'),
    b(key+'Dynamic Light',label+'采用环境光色',false,'用控制点采样色调制光色。','开启可使粒子响应控制点光色。'),
    v(key+'Direction',label+'朝向',[0,0,-1],'定义聚光锥轴向。','转动方向可移动被照亮的位置。'),
    f(key+'50% Distance',label+'半亮距离',64,'设置光照减弱到一半的距离。','调高后近处亮区扩大。'),
    f(key+'0% Distance',label+'截止距离',128,'超过此距离光照为零。','调高后照射得更远。'),
    f(key+'Spot Inner Cone',label+'内锥角',30,'设置聚光灯全亮区域角度。','增大会拓宽明亮中心。'),
    f(key+'Spot Outer Cone',label+'外锥角',45,'设置聚光灯边缘角度。','增大会扩大外侧过渡区。'),
  ].map(p=>p.key.endsWith('Color') && n>1 ? {...p,defaultValue:[0,0,0,255]} : p)
})
const vectorField = (key:string) => param(key,'目标向量属性','选择被写入的三分量粒子属性。','位置产生位移，颜色改变色调，法线改变朝向。',
  {type:'int',value:6},'enum',{options:[{value:0,label:'位置'},{value:6,label:'颜色'},{value:21,label:'法线（预览）'}]})
const initializer = (name:string,label:string,summary:string,params:ParamSpec[])=>stage('initializers',name,label,'起源初始化器',summary,params)
const textParam = (key:string,label:string,value:string,desc:string,hint:string) => param(key,label,desc,hint,{type:'string',value},'string')
const collisionGroup = (key:string) => textParam(key,'碰撞分组','NONE','指定游戏射线的碰撞组。','地图中影响可命中的实体，预览统一使用 Z=0 地面。')
const hitboxSet = () => textParam('hitbox set','命中框集合','effects','指定游戏模型的命中框集合。','预览使用控制点上的 72 HU 人形替代体，命中框名称保留供游戏使用。')
function spatialSpecs(): OperatorSpec[] {
  return [
    initializer('Cull relative to Ray Trace Environment','环境射线筛选','从出生点检测射线命中，预览用 Z=0 地面近似地图射线环境。',[
      b('cull on miss','未命中时剔除',false,'选择保留或剔除命中射线的粒子。','开启后仅保留能命中地面的粒子。'),
      b('velocity test adjust lifespan','按撞击时间调整寿命',false,'使用飞行至命中位置的时间更新寿命。','开启后降雨可在触地时结束。'),
      b('use velocity for test direction','按速度方向检测',false,'选用当前速度或固定检测方向。','开启后朝上运动的粒子不会射中下方地面。'),
      v('cull normal','剔除参考方向',[0,0,-1],'预览在没有指定检测方向时，沿此向量进行平面测试。','改变 Z 符号会改变射线向上或向下的方向。'),
      v('test direction','检测射线方向',[0,0,-1],'给固定方向检测指定世界空间向量。','负 Z 向地面检测，正 Z 向上检测。'),
      textParam('ray trace environment name','射线环境名称','','指定游戏中的射线环境。','预览使用地面，环境名保留用于导出。'),
    ]),
    initializer('Velocity Repulse from World','世界表面排斥','按与预览地面的距离沿法线增加速度或位移。',[
      cp(),v('minimum velocity','最小排斥量',[0,0,0],'各轴排斥量的随机下界。','提高 Z 可加强触地后的上推。'),
      v('maximum velocity','最大排斥量',[1,1,1],'各轴排斥量的随机上界。','更大的范围使强弱差别更明显。'),
      collisionGroup('collision group'),b('Per Particle World Collision Tests','逐粒子检测',false,'从粒子或控制点采样地面距离。','开启后同批粒子可有不同排斥强度。'),
      b('Use radius for Per Particle Trace Length','粒径作检测距离',false,'逐粒子模式下用半径决定检测范围。','开启后大粒子从更高的位置感受到地面。'),
      b('Offset instead of accelerate','改为位移',false,'将排斥写入出生位置。','开启后粒子直接离开表面，关闭时改变速度。'),
      b('Offset proportional to radius 0/1','位移按粒径缩放',false,'将位置偏移乘以半径。','开启后大粒子离地更远。'),
      f('Trace Length','检测长度',32,'限定表面排斥的最大采样范围。','调高后离地较远的粒子也会被排斥。',units),
      b('Inherit from Parent','继承父系统采样',false,'读取父系统广播的排斥方向与强度。','开启后子粒子复用父系统的地面采样。'),
      i('control points to broadcast to children (n + 1)','广播起始控制点',-1,'向子系统传递排斥采样，负一关闭广播。','配合子系统的继承选项，可统一父子效果的排斥强度。'),
      i('Child Group ID to affect','接收子组编号',0,'只将排斥样本传给指定分组的子系统。','不同编号可让多个子系统使用各自的排斥数据。'),
    ]),
    stage('constraints','Prevent passing through a plane','平面阻挡','位置约束','把平面背面的粒子投回平面，并移除入射法向速度。',[
      cpNumber('control point number','平面参考点'),b('global normal','世界空间法线',false,'选择世界轴或控制点局部轴解释法线。','关闭后旋转控制点也会旋转平面。'),
      b('global origin','世界空间原点',false,'选择世界坐标或控制点局部坐标解释平面位置。','开启后平面固定在世界空间。'),
      v('plane normal','平面法线',[0,0,1],'法线指向粒子可以活动的一侧。','翻转法线会反转阻挡方向。'),
      v('plane point','平面上的点',[0,0,0],'指定穿过的空间位置。','沿法线平移会移动阻挡面。'),
    ]),
    operator('Cull when crossing plane','越过平面时剔除','剔除位于平面负半空间的粒子。',[
      cpNumber('Control Point for point on plane','平面控制点'),f('Cull plane offset','沿法线偏移',0,'移动平面相对控制点的有向距离。','增大会沿法线扩大剔除区。'),
      v('Plane Normal','平面法线',[0,0,1],'指定保留半空间。','翻转法线会交换两侧。'),
    ]),
    operator('Cull when crossing sphere','越过球界时剔除','以控制点和偏移定义球心，按半径选择保留球内或球外粒子。',[
      cpNumber('Control Point','球心控制点'),v('Control Point offset','球心偏移',[0,0,0],'移动球心相对控制点的位置。','改变某一轴会平移球形筛选区域。'),
      f('Cull Distance','球半径',64,'设置球形边界的半径。','增大会扩大球内区域。',units),
      b('Cull inside instead of outside','剔除球内',false,'反转球内外的淘汰条件。','开启后球心周围会出现空洞。'),
    ]),
    initializer('Lifetime from Time to Impact','由撞击时间设定寿命','按当前飞行方向射向 Z=0 平面，用命中距离和速度计算寿命。',[
      f('maximum trace length','最大检测距离',2048,'设置射线最大长度。','提高后可预测更远的撞击。',units),
      collisionGroup('trace collision group'),b('collide with water','包含水面',false,'游戏中检测水面与固体。','开启后可在水面结束飞行，预览统一求交于地面。'),
      f('trace offset','射线起点偏移',0,'沿飞行方向移动检测起点。','负值允许从出生点之前开始检测。',units),
      f('trace recycle tolerance','采样复用容差',64,'指定游戏中可以复用相邻射线的范围。','增大可加快游戏内查询，平面预览直接精确求交。',units),
      i('maximum points to cache','采样缓存上限',16,'限制游戏内记录的撞击点数量。','增加可复用更多查询，预览平面无需缓存。'),
      v('bias distance','距离分量倍率',[1,1,1],'按轴缩放用于寿命计算的命中距离。','较大的 Z 倍率会延长垂直下落粒子的估计寿命。'),
    ]),
    operator('Set Control Point to Impact Point','将控制点放到命中点','从一个控制点射向预览地面，把命中点写入另一个控制点。',[
      cpNumber('Control Point to Trace From','起始控制点'),cpNumber('Control Point to Set','目标控制点',1),
      v('Trace Direction Override','指定射线方向',[0,0,0],'非零向量指定世界方向，零使用起点的前向。','负 Z 可探测下方地面。'),
      f('Max Trace Length','最大射程',512,'限定射线最远终点。','提高可探测更远的地面。',units),
      f('Trace Update Rate','采样间隔',0,'设置重新检测的最短时间。','调高会降低更新频率，零表示逐步更新。',seconds),
      f('Offset End Point Amount','终点法线偏移',0,'将命中控制点沿表面法线平移。','正值可让次级特效略微浮于地面。',units),collisionGroup('trace collision group'),
    ]),
    initializer('Position on Model Random','随机模型出生点','未绑定 MDL 时在高 72 HU 的人形椭球替代体上取点，随控制点平移与旋转。',[
      cp(),i('force to be inside model','内部采样尝试',0,'正值要求点落在模型体积内部。','零时预览取表面点，正值时可到达内部。'),
      i('hitbox scale','旧版命中框缩放',1,'旧版文件的命中框大小。','调大会扩大替代体，存在新版浮点倍率时由新版取值。'),
      f('model hitbox scale','模型命中框倍率',1,'整体缩放取样命中框。','减小会把出生点收拢到命中框中心。'),
      v('direction bias','采样方向偏向',[0,0,0],'选择更接近偏向方向的表面点。','提高 Z 会让头部附近的出生点增多。'),
      i('desired hitbox','指定命中框',-1,'选择游戏模型上的命中框。','负一使用全身，指定编号时预览用下、中、上三个高度区间近似。'),hitboxSet(),
    ]),
    operator('Movement Lock to Bone','随骨骼移动','预览用 72 HU 替代体的刚性控制点变换近似骨骼运动，按粒龄逐渐释放。',[
      cp(),f('lifetime fade start','开始释放比例',0.5,'指定减弱绑定时的寿命比例。','调高后随动维持更久。',fraction),
      f('lifetime fade end','完全释放比例',1,'指定完全释放时的寿命比例。','调高后骨骼运动的影响持续更久。',fraction),hitboxSet(),
    ]),
    initializer('Position Modify Warp Random','随机拉伸出生分布','绕参考控制点按局部轴拉伸出生位置和初速度。',[
      cpNumber('control point number','变形中心'),v('warp min','最小拉伸',[1,1,1],'指定各轴随机倍率的下限或过渡起点。','小于一会压缩对应轴。'),
      v('warp max','最大拉伸',[1,1,1],'指定各轴随机倍率的上限或过渡终点。','大于一会拉长对应轴。'),
      f('warp transition start time','过渡开始时刻',0,'指定从起始倍率过渡的起点。','调高会推迟拉伸变化。'),
      f('warp transition time (treats min/max as start/end sizes)','过渡长度',0,'正值使用时间过渡，零按范围随机。','调高延长从起点到终点的变化。'),
      b('reverse warp (0/1)','反向过渡',false,'对调过渡的起止倍率。','开启后收缩可以变成膨胀。'),
      b('use particle count instead of time','按出生序号推进',false,'以发射数量替代秒数推进过渡。','开启后第几个出生决定当前倍率。'),
    ]),
  ]
}
const operator = (name:string,label:string,summary:string,params:ParamSpec[])=>stage('operators',name,label,'起源运算器',summary,params)
const initRemap = initializer('Remap Initial Scalar','出生属性映射','将出生时的输入标量映射为另一项粒子属性。',[field('input field',8),...remapRange,...emitterWindow])
const cpRemap = [cpNumber('input control point number','输入控制点'),i('input field 0-2 X/Y/Z','坐标分量',0,'选择 X、Y 或 Z 作为输入。','选择 Z 可随高度改变输出。',{min:0,max:2}),...remapRange]
const extendedSpecs: OperatorSpec[] = [
  initializer('Position In CP Hierarchy','沿控制点链出生','在起止控制点之间的相邻线段上采样，随时间延长有效路径。',[
    ...pathParams,f('growth time','路径展开时间',0,'规定从起点延伸至终点所用秒数。','调高使粒子群沿路径逐渐展开。',seconds),
    b('use highest supplied end point','采用最高有效控制点',false,'以最后一个已移位的控制点结束路径。','开启后增设的控制点会延长轨迹。'),
    v('distance_bias','散布方向倍率',[1,1,1],'逐轴缩放路径周围的散布。','将 Z 设为零可压平分布。'),
    v('distance_bias_absolute_value','单侧散布',[0,0,0],'非零分量对该轴偏移取绝对值。','开启某轴后粒子只向其正侧分散。')]),
  initializer('Position from Parent Cache','从父粒子采样','在活动父粒子的位置附加局部偏移，独立预览时使用控制点原点。',[
    v('Local Offset Min','偏移下界',[0,0,0],'规定局部偏移的各轴下界。','减小可向负轴扩展。'),
    v('Local Offset Max','偏移上界',[0,0,0],'规定局部偏移的各轴上界。','提高可扩大子粒子分布。'),
    b('Set Normal','继承法线',false,'复制采样父粒子的法线。','开启后定向精灵会匹配父粒子朝向。')]),
  initializer('Color Lit Per Particle','出生环境光染色','使用控制点光色近似地图采光，按光照偏置与钳位范围混合出生色。',[
    ...specsOf('Color Random').slice(0,2),
    param('tint clamp min','环境光下界','限制采样光色的最低通道值。','提高下界可照亮暗部。',{type:'color',value:[0,0,0,0]},'color'),
    color('tint clamp max','环境光上界','限制采样光色的最高通道值。','降低上界可压暗亮部。'),
    f('light bias','光照权重',1,'在随机出生色与受光色之间插值。','提高后环境光的影响更明显。',fraction),
    i('tint blend mode','染色模式',0,'选择相乘、替换或相加。','相加可让粒子比原色更亮。',{min:0,max:2}),
    f('light amplification amount','光照增益',1,'缩放参与混色的环境光。','调高能增强暗处的着色。')]),
  operator('Set Control Point To Player','控制点跟随观察者','预览中用相机的起源坐标代表玩家位置，再叠加偏移。',[
    cpNumber('Control Point Number','写入控制点'),v('Control Point Offset','位置偏移',[0,0,0],'在观察者位置上增加的三轴位移。','提高 Z 会把发射点抬到视点上方。')]),
  operator('Noise Vector','向量噪波','按粒子位置采样三轴连续噪波，驱动颜色、法线或位置。',[vectorField('output field'),
    f('noise coordinate scale','空间频率',0.1,'缩放位置的噪波采样坐标。','提高使相邻粒子的颜色或位移差异更大。'),
    v('output minimum','输出下界',[0,0,0],'规定各通道的最小结果。','抬高颜色下界可避免暗斑。'),
    v('output maximum','输出上界',[1,1,1],'规定各通道的最大结果。','扩大上下界差值可加强变化。')]),
  operator('Cull Random','随机提前回收','按粒子随机数和年龄，在指定时间窗内回收选中的粒子。',[
    f('Cull Start Time','最早回收时刻',0,'设定回收时刻的寿命比例下界。','调高能保证更多粒子度过出生阶段。',fraction),
    f('Cull End Time','最晚回收时刻',1,'设定回收时刻的寿命比例上界。','调高使淘汰分散到更长时间。',fraction),
    exponent('Cull Time Exponent','回收时刻偏置'),f('Cull Percentage','回收概率',0.5,'规定参与提前回收的粒子比例。','设为一会回收所有到达随机时刻的粒子。',fraction)]),
  operator('Remap Dot Product to Scalar','夹角映射标量','将两个控制点前向或粒子运动方向的点积映射成目标属性。',[
    cpNumber('first input control point','第一方向控制点'),cpNumber('second input control point','第二方向控制点',1),
    b('use particle velocity for first input','采样粒子速度',false,'使用速度方向替代第一控制点的前向。','开启后运动方向会改变输出。'),
    f('input minimum (-1 to 1)','点积下界',-1,'反向为负一，垂直为零。','提高后变化集中到更接近同向的角度。'),
    f('input maximum (-1 to 1)','点积上界',1,'同向为一。','降低后较小的夹角也能达到最大输出。'),
    ...remapRange.slice(2),b('output is scalar of current value','乘以当前值',false,'用映射结果缩放当前属性。','开启后变化会逐步累积。')]),
  operator('Set child control points from particle positions','用粒子驱动子控制点','按出生顺序将粒子位置复制给指定组的子系统。',[
    i('Group ID to affect','子系统组号',0,'选择接收控制点位置的子系统分组。','改变编号将改为驱动另一组子效果。'),
    cpNumber('First control point to set','首个目标控制点'),
    i('# of control points to set','连续控制点数',1,'从首个目标点开始依次写入位置。','增大可把更多粒子转为子效果锚点。',{min:0,max:8}),
    i('first particle to copy','首个源粒子',0,'选取第一个要复制的存活粒子序号。','增大会跳过较早的粒子。',{min:0})]),
  operator('Set Control Point Positions','批量设置控制点位置','在本系统及其子系统中放置最多四个控制点。',[
    cpNumber('Control Point to offset positions from','参考控制点'),b('Set positions in world space','使用世界坐标',false,'决定位置按绝对世界坐标还是相对参考点解释。','开启后位置固定于世界空间。'),
    ...['First','Second','Third','Fourth'].flatMap((word,j)=>[
      cpNumber(word+' Control Point Number','第'+(j+1)+'个目标点',j+1),cpNumber(word+' Control Point Parent','第'+(j+1)+'个父控制点'),
      v(word+' Control Point Location','第'+(j+1)+'个目标位置',[0,0,0],'指定控制点位置或偏移。','改动会平移此控制点驱动的效果。')])]),
  stage('constraints','Constrain distance to path between two control points','限制到曲线路径的距离','路径约束','随粒子年龄沿控制点曲线前进，并把粒子限制在路径周围。',[
    ...pathParams.filter(s=>s.key!=='bulge' && s.key!=='maximum distance'),
    f('minimum distance','最小路径距离',0,'把粒子从路径中心向外撑开。','增大会使束心中空。'),
    f('maximum distance','起点最大距离',0,'设置路径起点的最大半径。','增大使起点粒子分布更宽。'),
    f('maximum distance middle','中部最大距离',-1,'设置中段最大半径，负数沿用起点。','增大使粒子束中段膨胀。'),
    f('maximum distance end','终点最大距离',-1,'设置终段最大半径，负数沿用起点。','降低会收紧末端。'),
    f('travel time','路径通过时长',1,'设置中心点从起点到终点移动所需秒数。','增大使路径中心移动更慢。',seconds),
    f('random bulge','曲线拱度',0,'使路径中心偏离起终点连线。','提高绝对值会增大曲率。')]),
  operator('Remap Distance to Control Point to Scalar','控制点距离映射标量','按粒子离参考点的距离调制目标属性，可用地面预览遮挡。',[
    cpNumber('control point','参考控制点'),f('distance minimum','距离下界',0,'规定输出起点处距离。','调高会扩大近处恒定区域。'),
    f('distance maximum','距离上界',64,'规定输出终点处距离。','增加会扩大过渡范围。'),...remapRange.slice(2,6),
    b('only active within specified distance','仅处理距离区间',false,'保留距离区间以外的原值。','开启后映射只作用在球壳内。'),
    b('output is scalar of current value','乘以当前值',false,'将映射值作为当前值的倍率。','开启后可连续放大或衰减。'),
    b('ensure line of sight','检查视线',false,'检查粒子到控制点之间是否被预览地面遮挡。','开启后被地面遮挡处会减弱。'),
    f('Maximum Trace Length','最大检测距离',-1,'限制视线检测范围，负数表示不限。','增大可检测更远的遮挡。'),
    f('LOS Failure Scalar','遮挡时倍率',0,'设置检测失败后距离输入的缩放倍率。','调低可增强遮挡导致的变化。'),
    param('LOS collision group','视线碰撞组','标识引擎射线检测使用的游戏碰撞组。','游戏中切换组会改变遮挡物范围，预览只检测地面。',{type:'string',value:'NONE'},'string')]),
  initRemap,initializer('Remap Scalar','出生标量重映射',initRemap.summary,[...initRemap.params]),
  operator('Remap Scalar','运行时标量重映射','每步把一个标量的范围映射到目标属性。',[field('input field',8),...remapRange]),
  initializer('Remap Control Point to Scalar','控制点坐标映射','将指定控制点的一轴坐标映射为出生属性。',[...cpRemap,...emitterWindow]),
  operator('Remap Control Point to Scalar','控制点动态映射','每步根据控制点指定分量修改粒子属性。',[...cpRemap]),
  initializer('Position Modify Offset Random','追加随机位置偏移','在已有出生位置上叠加偏移。',[cp(),
    v('offset min','偏移下界',[0,0,0],'规定各轴偏移下限。','降低可向负轴方向扩展。'),
    v('offset max','偏移上界',[0,0,0],'规定各轴偏移上限。','调高可扩大位置散布。'),
    b('offset proportional to radius 0/1','按粒径缩放',false,'将偏移量乘以当前粒子半径。','开启后大粒子会偏得更远。'),
    b('offset in local space 0/1','采用局部朝向',false,'先按控制点朝向变换偏移。','开启后整个分布随控制点转动。')]),
  initializer('Velocity Inherit from Control Point','继承控制点速度','将控制点运动速度叠加到新粒子初速度。',[cp(),
    f('velocity scale','继承倍率',1,'指定继承速度的比例。','调高会加长控制点运动方向的尾迹。')]),
  initializer('Rotation Yaw Flip Random','随机偏航翻转','以指定概率把粒子绕上轴翻转半圈。',[
    f('Flip Percentage','翻转概率',0.5,'控制偏航增加 180 度的粒子比例。','设为一可翻转全部粒子。',fraction)]),
  initializer('Rotation Yaw Random','随机偏航角','从指定偏航区间抽样以改变烟片朝向。',[
    f('yaw_initial','基础偏航',0,'指定偏航基准。','增大将统一转动朝向。'),f('yaw_offset_min','最小偏角',0,'规定附加角度下限。','降低可向反方向展开。'),
    f('yaw_offset_max','最大偏角',360,'规定附加角度上限。','提高使粒子朝向更加分散。'),exponent('yaw_random_exponent','偏角随机指数')]),
  initializer('Lifetime From Sequence','根据动画确定寿命','按粒子所选序列的真实帧数与播放速度设置寿命。',[
    f('Frames Per Second','每秒帧数',30,'序列帧数除以本值即为粒子寿命。','提高后寿命缩短，缺少序列数据时保留先前寿命。',{min:0.01})]),
  initializer('Sequence Two Random','随机副序列','为多层材质随机指定第二序列编号。',[...specsOf('Sequence Random')]),
  initializer('Remap Noise to Scalar','出生噪波映射','从时间和空间噪波中产生出生标量。',[field('output field'),...remapRange.slice(3,5),...noiseCoords,
    f('world time noise coordinate scale','世界时间采样倍率',0,'叠加全局时钟对噪波的影响。','提高使不同启动时刻表现不同。')]),
  initializer('Lifetime Pre-Age Noise','噪波预老化','出生时按噪波预先消耗部分寿命。',[...noiseCoords,
    f('start age minimum','初始年龄下界',0,'设定已经历寿命的最小比例。','提高后最年轻的粒子也会提前进入消散期。',fraction),
    f('start age maximum','初始年龄上界',1,'设定已经历寿命的最大比例。','调高后新生粒子中的老化差异增大。',fraction)]),
  initializer('Position Along Path Random','沿路径随机出生','在两个控制点定义的曲线上随机取出生位置。',pathParams),
  initializer('Position Along Path Sequential','沿路径顺序出生','沿控制点曲线依粒子出生顺序排列。',[...pathParams,
    i('particles to map from start to end','路径采样数',10,'指定填满路径的粒子数。','调高后连接的点更密。',{min:2}),
    b('restart behavior (0 = bounce, 1 = loop )','循环回到起点',false,'选择折返或从起点重新排列。','开启后抵达终点即跳到起点。')]),
  initializer('Remap Scalar to Vector','标量映射向量','利用一个粒子标量在两个向量端点间插值。',[field('input field',8),...remapRange.slice(0,2),
    vectorField('output field'),v('output minimum','输出起点',[0,0,0],'指定输入下界对应的结果。','改变分量会移动或着色起端粒子。'),
    v('output maximum','输出终点',[1,1,1],'指定输入上界对应的结果。','增大某个分量会增强该方向或颜色。'),
    ...emitterWindow,cp(),b('use local system','使用局部坐标',false,'使空间向量随控制点旋转。','开启后位置图案会随参考方向转动。'),remapRange[5]]),
  operator('Movement Dampen Relative to Control Point','近控制点阻尼','在控制点附近衰减粒子的相对运动。',[cp(),
    f('falloff range','作用半径',100,'指定阻尼的空间范围。','提高使更远的粒子也减速。'),f('dampen scale','阻尼强度',1,'控制近中心的速度衰减。','调高使粒子更快随控制点停下。')]),
  operator('Movement Rotate Particle Around Axis','粒子绕轴公转','绕控制点定义的轴转动粒子位置和运动方向。',[
    v('Rotation Axis','旋转轴',[0,0,1],'确定绕行轴线。','更改轴向可将水平绕行转为侧向。'),
    f('Rotation Rate','公转角速度',90,'指定每秒旋转角度。','增大绝对值会加快公转。'),
    cpNumber('Local Space Control Point','旋转中心'),b('Use Local Space','局部轴',false,'通过参考控制点变换旋转轴。','开启后旋转平面跟随控制点转动。')]),
  operator('Alpha Fade and Decay for Tracers','曳光淡变与回收','按照曳光粒子的寿命曲线调整透明度，到期回收。',[...specsOf('Alpha Fade and Decay')]),
  ...['In','Out'].map((part,j)=>operator('Alpha Fade '+part+' Simple',j?'简单淡出':'简单淡入',j?'在寿命末段平滑消失。':'在寿命初段逐渐显现。',[
    f('proportional fade '+part.toLowerCase()+' time',j?'淡出寿命占比':'淡入寿命占比',0.25,'指定透明过渡占总寿命的比例。','提高会使透明度变化更缓慢。',fraction)])),
  ...['Alpha','Radius','Velocity'].map((part,j)=>operator('Lifespan Minimum '+part+' Decay',['低透明度回收','小半径回收','低速回收'][j],
    '当粒子的'+['透明度','半径','速度大小'][j]+'低于阈值时立即销毁。',[f('minimum '+part.toLowerCase(),'回收阈值',0.01,'指定保留粒子需要达到的下限。','调高将更早回收粒子。')])),
  operator('Color Light from Control Point','控制点灯光染色','按粒子与控制点灯光的距离和聚光锥角计算颜色。',[...lightParams,
    b('Clamp Minimum Light Value to Initial Color','初始色作下界',false,'限制最终颜色下限。','开启后阴暗区域也能保留出生色亮度。'),
    b('Clamp Maximum Light Value to Initial Color','初始色作上界',false,'限制最终颜色上限。','开启后叠灯不会超过出生色亮度。')]),
  operator('Remap Speed to Scalar','速度映射标量','利用粒子当前速度大小控制另一属性。',[...remapRange]),
  operator('Clamp Scalar','限制标量范围','将目标属性钳制在两个端点之间。',remapRange.slice(2,5)),
  operator('Lerp Initial Scalar','从初始值插值','从粒子出生时的数值过渡到指定目标。',lerpParams),
  operator('Lerp EndCap Scalar','结束阶段标量插值','停止发射或进入结束子系统后，从此刻的属性值向目标过渡。',[field('output field'),lerpParams[1],
    f('lerp time','过渡时长',1,'指定结束效果达到目标需要的秒数。','提高可延长收尾动画。',seconds)]),
  operator('Oscillate Vector','周期向量振荡','分别按三轴频率对颜色或位置产生周期变化。',[vectorField('oscillation field'),
    ...['rate min','rate max','frequency min','frequency max'].map((key,j)=>v('oscillation '+key,['振幅下界','振幅上界','频率下界','频率上界'][j],[1,1,1],
      '分别设置三个通道的随机区间端点。',j<2?'提高对应分量会加强该方向的变化。':'提高对应分量会加快该方向的振荡。')),
    b('proportional 0/1','按归一化寿命',true,'选用寿命比例或秒作为相位。','开启后不同寿命粒子的周期数相近。'),
    f('oscillation multiplier','相位倍率',2,'缩放振荡的相位频率。','提高使变化更快。'),f('oscillation start phase','起始相位',0.5,'设定振荡的相位偏移。','变化会调整最初的变化方向。'),
    b('start/end proportional','时间窗按寿命比例',true,'选择时间窗的单位。','关闭后以秒设置起止时刻。'),
    ...['start time min','start time max','end time min','end time max'].map((k,j)=>f(k,['起始时刻下界','起始时刻上界','终止时刻下界','终止时刻上界'][j],j<2?0:1,'指定每粒子随机作用窗口。','调高将推迟相应的时间边界。'))]),
  stage('renderers','Render Models','模型粒子','模型','为粒子指定模型、皮肤与动画，可在模型预览不可用时使用简化几何体。',[
    param('sequence 0 model','模型路径','指定第零序列的 MDL 路径。','替换模型会改变粒子的三维轮廓。',{type:'string',value:''},'string'),
    i('skin number','皮肤编号',0,'指定模型皮肤组。','切换可改变模型材质。'),b('orient model z to normal','朝向法线',false,'让模型上轴朝向粒子法线。','开启后模型可贴合表面方向。'),
    b('scale animation rate','按属性缩放动画速度',false,'使用粒子属性调制模型播放速率。','开启后不同粒子可有不同动作速度。'),field('animation rate scale field'),
    param('activity override','动画活动覆盖','指定模型播放的活动。','空值保留默认活动。',{type:'string',value:''},'string')]),
]
/** The founding catalog remains a stable preset contract; UI pickers use this full list. */
export const ALL_OPERATOR_SPECS = [...OPERATOR_SPECS,...extendedSpecs,...spatialSpecs()]
for (const op of ALL_OPERATOR_SPECS)
  if (op.pipeline === 'operators') op.params.push(...operatorEnvelope)

const canonical = (key: string) => key.trim().toLowerCase().replace(/[ _-]+/g,'_')
const byName = new Map(ALL_OPERATOR_SPECS.map(spec => [canonical(spec.functionName),spec]))
const aliases: Record<string,string> = {
  'Create Within Sphere':'Position Within Sphere Random','Create Within Box':'Position Within Box Random',
  'Create Along Ring':'Position Along Ring','Position Offset Random':'Position Modify Offset Random',
  'position_within_sphere':'Position Within Sphere Random','position_within_box':'Position Within Box Random',
  'position_offset_random':'Position Modify Offset Random','Inherit Velocity':'Velocity Inherit from Control Point',
  'Initial Velocity Noise':'Velocity Noise','Initial Scalar Noise':'Remap Noise to Scalar','Creation Noise':'Remap Noise to Scalar',
  'Randomly Flip Yaw':'Rotation Yaw Flip Random','Sequence Life Time':'Lifetime From Sequence','Pre-Age Noise':'Lifetime Pre-Age Noise',
  'Dampen Movement Relative to Control Point':'Movement Dampen Relative to Control Point','Position Lock to Control Point':'Movement Lock to Control Point',
  'postion_lock_to_controlpoint':'Movement Lock to Control Point','controlpoint_light':'Color Light from Control Point',
  'random yaw':'Rotation Yaw Random','Noise Scalar':'Noise','basic_movement':'Movement Basic','rotation_movement':'Rotation Basic',
}
for (const [alias,name] of Object.entries(aliases)) byName.set(canonical(alias),byName.get(canonical(name))!)
const stageIndex = new Map(ALL_OPERATOR_SPECS.map(spec=>[spec.pipeline+':'+canonical(spec.functionName),spec]))
// Native spellings are scoped to a function: e.g. sphere and velocity initializers
// both use "speed_in_local_coordinate_system_min" for different editor controls.
const nativeSpellings: Record<string, {name?: string; keys: Record<string,string>}> = {
  'Position Along Ring': {keys:{initial_radius:'initial radius',even_distribution:'even distribution'}},
  'render_animated_sprites': {keys:{animation_rate:'animation rate',second_sequence_animation_rate:'second sequence animation rate'}},
  'render_sprite_trail': {keys:{min_length:'min length',max_length:'max length',length_fade_in_time:'length fade in time'}},
  'emit_instantaneously': {keys:{maximum_emission_per_frame:'maximum emission per frame'}},
  'emit_continuously': {keys:{scale_control_point:'emission count scale control point'}},
  'Oscillate Scalar': {keys:{proportional_op:'proportional 0/1'}},
  'Movement Basic': {keys:{max_constraint_passes:'max constraint passes'}},
  'Prevent passing through static world': {name:'Collision via traces',keys:{
    bounce_amount:'amount of bounce', slide_amount:'amount of slide', radius_scale:'radius scale',
    kill_particle:'kill particle on collision',
  }},
  'Pull Towards Control Point': {name:'Pull towards control point',keys:{
    amount_of_force:'amount of force', falloff_power:'falloff power', control_point_number:'control point number',
  }},
  'Twist Around Axis': {name:'twist around axis',keys:{
    amount_of_force:'amount of force', twist_axis:'twist axis', object_local_space:'object local space axis 0/1',
  }},
  'Velocity Random': {keys:{velocity_min:'speed_in_local_coordinate_system_min',velocity_max:'speed_in_local_coordinate_system_max'}},
  'Velocity Noise': {keys:{
    output_min:'output minimum', output_max:'output maximum',
    noise_coordinate_scale:'Spatial Noise Coordinate Scale', noise_scale:'Time Noise Coordinate Scale',
  }},
  'Rotation Speed Random': {keys:{rotation_random_flip:'randomly_flip_direction'}},
}
const nativeKeyIndex = new Map<string, Map<string,string>>()
for (const [name, spelling] of Object.entries(nativeSpellings)) {
  if (spelling.name) byName.set(canonical(spelling.name), byName.get(canonical(name))!)
  nativeKeyIndex.set(name,new Map(Object.entries(spelling.keys).map(([key, native]) => [canonical(native),key])))
}
export function getNativeParamKey(functionName: string, key: string): string {
  const op = byName.get(canonical(functionName))
  if (op?.pipeline === 'operators' && operatorEnvelope.some(spec => spec.key === key))
    return key.replaceAll('_',' ')
  const name = op?.functionName
  return name && Object.hasOwn(nativeSpellings,name) && Object.hasOwn(nativeSpellings[name].keys,key)
    ? nativeSpellings[name].keys[key] : key
}
export function getNativeFunctionName(functionName: string): string {
  const name = byName.get(canonical(functionName))?.functionName
  return name && Object.hasOwn(nativeSpellings,name) ? nativeSpellings[name].name ?? name : name ?? functionName
}
const nativeEnvelope = [
  ...['time offset','time scale','strength scale'].map((k,j)=>i('operator '+k+' seed',['时钟偏移种子','时钟倍率种子','强度倍率种子'][j],0,
    '为此模块选择可重复的随机分布。','更换种子会改变随机取样结果。')),
  ...['time offset','time scale','strength random scale'].flatMap((k,j)=>['min','max'].map((side,s)=>
    f('operator '+k+' '+side,['时钟偏移','时钟倍率','强度倍率'][j]+(s?'上界':'下界'),j?1:0,'指定模块随机区间的端点。','扩大区间会增加实例间的作用差异。'))),
  f('operator time strength random scale max','时间相关强度上限',1,'控制时间相关强度随机倍率的上界。','提高可加强部分阶段的作用。'),
  i('operator end cap state','生效阶段',-1,'负一用于全程，零用于常规阶段，一用于结束阶段。','选择结束阶段会将作用推迟到停止发射后。',{min:-1,max:1}),
]
const sharedParams = new Map([...universalControls,...operatorEnvelope,...nativeEnvelope, ...SYSTEM_PROPERTY_SPECS].map(spec => [canonical(spec.key), spec]))
for (const [alias, key] of Object.entries({
  'constant_radius':'radius', 'constant_color':'color', 'constant_rotation':'rotation', 'constant_rotation_speed':'rotation_speed',
  'disable_child':'m_bDisableChild', 'end_cap_effect':'m_bEndCap',
})) sharedParams.set(canonical(alias), sharedParams.get(canonical(key))!)

export function getOperatorSpec(functionName: string, pipeline: Stage = 'operators'): OperatorSpec {
  return stageIndex.get(pipeline+':'+canonical(functionName)) ?? byName.get(canonical(functionName)) ?? stage(pipeline,functionName,'起源扩展模块（' + functionName + '）','扩展模块',
    '此函数由起源游戏或扩展注册；编辑器保留原函数名、参数与元素引用，具体行为取决于宿主实现。', [])
}
function inferredControl(type: DmxValue['type']): ParamControlType {
  switch (type) {
    case 'int': case 'float': case 'bool': case 'color': case 'vector3': return type
    case 'qangle': return 'vector3'
    case 'time': return 'float'
    case 'element': return 'childRef'
    default: return 'string'
  }
}
export function getParamSpec(functionName: string, key: string, dmxValue?: DmxValue): ParamSpec {
  const spelling = canonical(key)
  const op = byName.get(canonical(functionName))
  const id = op ? nativeKeyIndex.get(op.functionName)?.get(spelling) ?? spelling : spelling
  const known = op?.params.find(item => canonical(item.key) === id)
    ?? stageIndex.get('initializers:'+canonical(functionName))?.params.find(item => canonical(item.key)===id)
    ?? sharedParams.get(id)
  if (known) return known
  const value = dmxValue ?? {type:'string',value:''}
  return param(key,'起源扩展参数（' + key + '）','保留导入时的 DMX 类型和原值，可随粒子文件一同导出。',
    '该参数的视觉作用由原游戏模块定义，可对照实机调整。',value,inferredControl(value.type))
}

export function createOperatorNode(functionName: string,pipeline?:Stage): ParticleOperatorNode {
  const spec = getOperatorSpec(functionName,pipeline)
  const params: Attributes = { functionName: {type:'string',value:spec.functionName} }
  for (const p of spec.params)
    params[p.key] = {type:p.dmxType,value:structuredClone(p.defaultValue)} as DmxValue
  return {
    id: crypto.randomUUID(), name: spec.functionName, params,
    get functionName() { return this.params.functionName?.type === 'string' ? this.params.functionName.value : this.name },
    set functionName(name: string) { this.params.functionName = {type:'string',value:name} },
    get enabled() { return !this.params.m_bDisableOperator?.value },
    set enabled(value: boolean) { this.params.m_bDisableOperator = {type:'bool',value:!value} },
  }
}
