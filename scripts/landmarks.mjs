// 地标表（坐标来自 OSM，调查阶段实测）。bearing = 相机相对目标的罗盘方位（0=正北，90=正东）。
export const LANDMARKS = [
  // 堤桥
  { id: 'baidi', name: '白堤', group: '堤桥', lat: 30.25509, lon: 120.14183, r: 0, cam: { dist: 420, bearing: 200, el: 22 }, desc: '西起孤山、东至断桥，长约 1 公里，把西湖分成里湖和外湖。堤上桃柳夹岸，中有锦带桥。' },
  { id: 'sudi', name: '苏堤', group: '堤桥', lat: 30.2414, lon: 120.1348, r: 0, cam: { dist: 600, bearing: 110, el: 20 }, desc: '南起南屏山麓、北至曲院风荷，长约 2.8 公里。堤上自南向北有映波、锁澜、望山、压堤、东浦、跨虹六桥。' },
  { id: 'yanggongdi', name: '杨公堤', group: '堤桥', lat: 30.243, lon: 120.1275, r: 0, cam: { dist: 350, bearing: 90, el: 20 }, desc: '西湖西岸的堤路，与苏堤平行，串联起曲院风荷、浴鹄湾、乌龟潭等水面。' },
  { id: 'duanqiao', name: '断桥', group: '堤桥', lat: 30.2609, lon: 120.14703, r: 16, cam: { dist: 150, bearing: 200, el: 16 }, desc: '白堤东端的单孔石拱桥，“断桥残雪”为西湖十景之一。' },
  { id: 'jindaiqiao', name: '锦带桥', group: '堤桥', lat: 30.25701, lon: 120.14366, r: 14, cam: { dist: 140, bearing: 180, el: 16 }, desc: '白堤上的单孔石拱桥，位于平湖秋月与断桥之间。' },
  { id: 'xilingqiao', name: '西泠桥', group: '堤桥', lat: 30.25405, lon: 120.13395, r: 14, cam: { dist: 150, bearing: 150, el: 16 }, desc: '孤山路上的石拱桥，连接孤山与北山街。' },
  { id: 'yudaiqiao', name: '玉带桥', group: '堤桥', lat: 30.25022, lon: 120.131, r: 12, cam: { dist: 130, bearing: 100, el: 16 }, desc: '曲院风荷内的石拱桥，桥身高拱如带。' },
  { id: 'shuangtouqiao', name: '双投桥', group: '堤桥', lat: 30.2353, lon: 120.15025, r: 12, cam: { dist: 130, bearing: 300, el: 16 }, desc: '西湖南线长桥公园一带的景观桥。' },
  { id: 'changqiao', name: '长桥', group: '堤桥', lat: 30.2358, lon: 120.1503, r: 12, cam: { dist: 150, bearing: 300, el: 16 }, desc: '西湖南线的景观桥，临近夕照山与净慈寺。' },
  { id: 'kuahongqiao', name: '跨虹桥', group: '堤桥', lat: 30.25278, lon: 120.13127, r: 12, cam: { dist: 130, bearing: 100, el: 16 }, desc: '苏堤六桥最北的一座。' },
  { id: 'dongpuqiao', name: '东浦桥', group: '堤桥', lat: 30.25061, lon: 120.13192, r: 12, cam: { dist: 130, bearing: 100, el: 16 }, desc: '苏堤六桥之一。' },
  { id: 'yadiqiao', name: '压堤桥', group: '堤桥', lat: 30.24638, lon: 120.13336, r: 12, cam: { dist: 130, bearing: 100, el: 16 }, desc: '苏堤六桥之一，“苏堤春晓”碑亭所在。' },
  { id: 'wangshanqiao', name: '望山桥', group: '堤桥', lat: 30.2414, lon: 120.1348, r: 12, cam: { dist: 130, bearing: 100, el: 16 }, desc: '苏堤六桥之一。' },
  { id: 'suolanqiao', name: '锁澜桥', group: '堤桥', lat: 30.23692, lon: 120.13636, r: 12, cam: { dist: 130, bearing: 100, el: 16 }, desc: '苏堤六桥之一。' },
  { id: 'yingboqiao', name: '映波桥', group: '堤桥', lat: 30.23296, lon: 120.13868, r: 12, cam: { dist: 130, bearing: 100, el: 16 }, desc: '苏堤六桥最南的一座。' },
  // 塔阁
  { id: 'leifengta', name: '雷峰塔', group: '塔阁', lat: 30.23386, lon: 120.145, r: 46, cam: { dist: 300, bearing: 330, el: 12 }, desc: '位于西湖南岸夕照山上，五层八角楼阁式塔，2002 年在原址重建。登塔可俯瞰西湖全景。' },
  { id: 'baochuta', name: '保俶塔', group: '塔阁', lat: 30.26334, lon: 120.14337, r: 18, cam: { dist: 210, bearing: 150, el: 10 }, desc: '位于宝石山上，八角七层砖塔，始建于北宋，现存塔身为 1933 年重建。塔身纤细，是西湖的标志性景观。' },
  { id: 'chenghuangge', name: '城隍阁', group: '塔阁', lat: 30.23893, lon: 120.15991, r: 40, cam: { dist: 230, bearing: 320, el: 10 }, desc: '位于吴山之巅，七层楼阁式建筑，可俯瞰西湖与钱塘江。' },
  { id: 'liuheta', name: '六和塔', group: '塔阁', lat: 30.19939, lon: 120.1297, r: 46, cam: { dist: 260, bearing: 200, el: 12 }, desc: '位于钱塘江畔月轮山，始建于北宋，现存塔身为清代重建。' },
  // 湖中
  { id: 'santanyinyue', name: '三潭印月', group: '湖中', lat: 30.24122, lon: 120.1404, r: 0, cam: { dist: 260, bearing: 20, el: 28 }, desc: '小瀛洲岛呈“田”字形，岛南湖面有三座石塔，“三潭印月”为西湖十景之一。' },
  { id: 'huxinting', name: '湖心亭', group: '湖中', lat: 30.24857, lon: 120.13965, r: 16, cam: { dist: 150, bearing: 60, el: 18 }, desc: '位于外西湖中央的小岛，四面环水。' },
  { id: 'ruangongdun', name: '阮公墩', group: '湖中', lat: 30.24881, lon: 120.13679, r: 14, cam: { dist: 130, bearing: 60, el: 20 }, desc: '外西湖中的小岛，以生态绿地为主。' },
  { id: 'jixianting', name: '集贤亭', group: '湖中', lat: 30.25314, lon: 120.15699, r: 12, cam: { dist: 110, bearing: 250, el: 14 }, desc: '湖滨公园内的水榭亭阁，伸入湖中。' },
  // 寺院
  { id: 'yuewangmiao', name: '岳王庙', group: '寺院', lat: 30.25457, lon: 120.12984, r: 70, cam: { dist: 150, bearing: 170, el: 18 }, desc: '位于栖霞岭南麓，纪念岳飞的祠庙。' },
  { id: 'jingcisi', name: '净慈寺', group: '寺院', lat: 30.23132, lon: 120.14434, r: 60, cam: { dist: 160, bearing: 20, el: 20 }, desc: '西湖南岸的千年古刹，与雷峰塔隔路相望。' },
  { id: 'lingyinsi', name: '灵隐寺', group: '寺院', lat: 30.2428, lon: 120.0968, r: 110, cam: { dist: 260, bearing: 80, el: 22 }, desc: '位于飞来峰下，始建于东晋，现为杭州著名古刹。' },
  { id: 'qianwangci', name: '钱王祠', group: '寺院', lat: 30.24544, lon: 120.15322, r: 50, cam: { dist: 140, bearing: 300, el: 18 }, desc: '纪念吴越国钱氏的祠庙，位于西湖南线。' },
  // 园景
  { id: 'pinghuqiuyue', name: '平湖秋月', group: '园景', lat: 30.2542, lon: 120.14161, r: 26, cam: { dist: 140, bearing: 170, el: 15 }, desc: '白堤西端的水榭，“平湖秋月”为西湖十景之一。' },
  { id: 'quyuanfenghe', name: '曲院风荷', group: '园景', lat: 30.25276, lon: 120.1287, r: 30, cam: { dist: 220, bearing: 120, el: 22 }, desc: '“曲院风荷”为西湖十景之一，以夏日荷花著称。' },
  { id: 'huagangguanyu', name: '花港观鱼', group: '园景', lat: 30.23315, lon: 120.1344, r: 30, cam: { dist: 220, bearing: 60, el: 22 }, desc: '“花港观鱼”为西湖十景之一，位于苏堤南段西侧。' },
  { id: 'liulangwenying', name: '柳浪闻莺', group: '园景', lat: 30.2419, lon: 120.15108, r: 30, cam: { dist: 220, bearing: 300, el: 20 }, desc: '“柳浪闻莺”为西湖十景之一，位于西湖东南岸，以垂柳著称。' },
  { id: 'louwailou', name: '楼外楼', group: '园景', lat: 30.25265, lon: 120.13607, r: 30, cam: { dist: 120, bearing: 160, el: 14 }, desc: '孤山南麓的著名餐馆，创建于 1848 年。' },
  { id: 'yongjinmen', name: '涌金门', group: '园景', lat: 30.24962, lon: 120.15586, r: 16, cam: { dist: 160, bearing: 280, el: 16 }, desc: '西湖东岸的城门遗址一带。' },
  // 街巷
  { id: 'nanshanlu', name: '南山路', group: '街巷', lat: 30.236, lon: 120.149, r: 0, cam: { dist: 300, bearing: 300, el: 18 }, desc: '西湖南线的重要街道，沿湖一侧为公园与历史建筑，东接河坊街、吴山。' },
  { id: 'beishanjie', name: '北山街', group: '街巷', lat: 30.259, lon: 120.14, r: 0, cam: { dist: 300, bearing: 180, el: 20 }, desc: '西湖北岸的历史街区街道，沿湖一侧为民国建筑。' },
  // 山峦
  { id: 'baoshishan', name: '宝石山', group: '山峦', lat: 30.26242, lon: 120.14141, r: 0, cam: { dist: 500, bearing: 160, el: 14 }, desc: '西湖北岸的山丘，山上有保俶塔。' },
  { id: 'gushan', name: '孤山', group: '山峦', lat: 30.25419, lon: 120.13778, r: 0, cam: { dist: 420, bearing: 160, el: 24 }, desc: '西湖北里湖与外湖之间的天然岛屿，岛上有西泠印社、浙江省博物馆等。' },
  { id: 'wushan', name: '吴山', group: '山峦', lat: 30.23911, lon: 120.16008, r: 0, cam: { dist: 400, bearing: 330, el: 16 }, desc: '西湖南岸的山丘，城隍阁所在地。' },
  { id: 'yuhuangshan', name: '玉皇山', group: '山峦', lat: 30.21705, lon: 120.14011, r: 0, cam: { dist: 700, bearing: 20, el: 16 }, desc: '西湖南侧的山峰，海拔约 239 米。' },
  { id: 'nangaofeng', name: '南高峰', group: '山峦', lat: 30.22402, lon: 120.11759, r: 0, cam: { dist: 700, bearing: 60, el: 18 }, desc: '西湖南高峰，海拔约 257 米。' },
  { id: 'beigaofeng', name: '北高峰', group: '山峦', lat: 30.24793, lon: 120.09209, r: 0, cam: { dist: 800, bearing: 100, el: 18 }, desc: '灵隐景区后的高峰，海拔约 314 米。' },
  { id: 'jiuxi', name: '九溪烟树', group: '山峦', lat: 30.20462, lon: 120.10854, r: 0, cam: { dist: 300, bearing: 40, el: 22 }, desc: '九溪十八涧的景点，以溪水与红枫著称。' },
  { id: 'longjing', name: '龙井村', group: '山峦', lat: 30.22053, lon: 120.10204, r: 0, cam: { dist: 350, bearing: 90, el: 22 }, desc: '西湖龙井茶的核心产区村落。' },
  { id: 'hupao', name: '虎跑', group: '山峦', lat: 30.21256, lon: 120.13038, r: 0, cam: { dist: 220, bearing: 60, el: 20 }, desc: '虎跑泉所在地，以泉水泡龙井茶著称。' },
];
export const FEATURED = ['baidi', 'sudi', 'nanshanlu', 'leifengta', 'baochuta', 'duanqiao', 'santanyinyue', 'huxinting', 'chenghuangge'];
