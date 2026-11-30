# 数据模型

需求事实源：`docs/superpowers/specs/2026-11-27-attendance-tool-design.md`。本文档定义存储结构；表结构/字段含义变更必须先改本文档并经用户确认。

## 存储方式

- SQLite，驱动 sql.js（WebAssembly）。数据库文件：`app.getPath('userData')/attendance.db`
- 每次写操作后 `db.export()` 全量写盘；启动时读文件载入，文件不存在则建新库
- 备份 = 复制数据库文件到用户选择的位置
- 时间统一存本地朴素字符串 `YYYY-MM-DDTHH:mm:ss`，字符串比较即时间比较；展示层一律经 `formatDisplay` 转 `YYYY-MM-DD HH:mm:ss`（兼容旧版 UTC ISO 串，转回本地时间）

## 表结构（schema v1）

### alliance 同盟
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| name | TEXT NOT NULL UNIQUE | 同盟名 |
| created_at | TEXT NOT NULL | 创建时间 |

### season 赛季
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| alliance_id | INTEGER NOT NULL → alliance.id | |
| name | TEXT NOT NULL | 赛季名 |
| start_time | TEXT NOT NULL | 赛季开始时间 = 内置节点「赛季开始」，不另存节点行 |
| created_at | TEXT NOT NULL | |

归档为派生状态：同盟下 id 最大的赛季为活跃赛季，其余只读（可查看/筛选/导出，禁止增删考勤、节点、忽略名单）。

### node 阶段节点
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| season_id | INTEGER NOT NULL → season.id | |
| name | TEXT NOT NULL | 如「一阶段结束」「中期结算」 |
| time | TEXT NOT NULL | 时间标记 |

### member 成员档案（归属同盟，跨赛季）
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| alliance_id | INTEGER NOT NULL → alliance.id | |
| name | TEXT NOT NULL | 游戏昵称，UNIQUE(alliance_id, name) |
| status | TEXT NOT NULL | active 在盟 / left 退盟 / merged 已被合并 |
| merged_into_id | INTEGER NULL → member.id | 改名合并指向目标成员 |
| created_at | TEXT NOT NULL | |

上传按昵称精确匹配建档；命中 merged 成员时沿 merged_into_id 链解析到目标成员（禁止自动猜测合并）。退盟成员再次出现在表中自动恢复 active。

### attendance 考勤记录
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| season_id | INTEGER NOT NULL → season.id | |
| start_time | TEXT NOT NULL | 较早文件时间 |
| end_time | TEXT NOT NULL | 较晚文件时间 |
| ignored | TEXT NOT NULL | 忽略门阀名单，JSON 数组字符串 |
| deleted | INTEGER NOT NULL DEFAULT 0 | 软删除标记：1=已删除。统计、考勤历史、忽略名单记忆均排除；成员快照与原始 CSV 留档保留（spec §4.5/§10） |
| merge_group_id | INTEGER NULL | 考勤合并组标识，同组考勤共享同一值；NULL = 未合并。组标识取组内最小 attendance id，组扩展时全组统一为新的最小值（spec §4 考勤合并） |
| created_at | TEXT NOT NULL | |

既有库升级：启动时检测 attendance 无 deleted 列则 `ALTER TABLE attendance ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`；无 merge_group_id 列则 `ALTER TABLE attendance ADD COLUMN merge_group_id INTEGER`。

### upload 原始上传（每次考勤 2 行）
| 列 | 类型 | 说明 |
|---|---|---|
| id | INTEGER PK AUTOINCREMENT | |
| attendance_id | INTEGER NOT NULL → attendance.id | |
| filename | TEXT NOT NULL | 原始文件名 |
| file_time | TEXT NOT NULL | 文件名解析时间（或手动指定） |
| raw_csv | TEXT NOT NULL | 解码后的 CSV 全文留档 |

### member_snapshot 成员快照（每份表每人一行，14 列全字段）
| 列 | 类型 | 来源列 |
|---|---|---|
| id | INTEGER PK | |
| upload_id | INTEGER NOT NULL → upload.id | |
| member_id | INTEGER NOT NULL → member.id | |
| name | TEXT NOT NULL | 成员 |
| alliance_rank | INTEGER | 同盟贡献排行 |
| server_rank | INTEGER | 本服贡献排行 |
| contribution_week | INTEGER | 贡献本周 |
| merit_week | INTEGER | 战功本周 |
| assist_week | INTEGER | 助攻本周 |
| donation_week | INTEGER | 捐献本周 |
| contribution_total | INTEGER | 贡献总量 |
| merit_total | INTEGER | 战功总量 |
| assist_total | INTEGER | 助攻总量 |
| donation_total | INTEGER | 捐献总量 |
| power | INTEGER | 势力值 |
| region | TEXT | 所属势力 |
| faction | TEXT | 门阀 |

### app_setting 应用设置
| 列 | 类型 | 说明 |
|---|---|---|
| key | TEXT PK | 如 last_alliance_id |
| value | TEXT NOT NULL | |

## 删除语义

- 删除考勤：软删除（deleted=1），统计自动回滚，成员快照与原始 CSV 留档保留；合并单元按整组软删除，组内单份不可单独删除，需先解除合并（spec §4 考勤合并）
- 删除赛季：硬删除级联——该赛季节点、考勤（含软删记录）、两次上传的原始 CSV 与成员快照一并删除；成员档案跨赛季保留
- 删除同盟：硬删除级联——其下全部赛季数据 + 成员档案（含合并链）一并删除
- 设置页的改名 / 删除不受归档只读限制（spec §3 设置页）

## 派生数据（不落库）

- 出勤判定：两份快照按昵称匹配，战功总量差 > 0 出勤；仅后表有 = 新人不计；仅前表有 = 退盟剔除
- 合并单元：同 merge_group_id 且未删除的考勤折叠为一个逻辑考勤单元（查询层派生，不物化）。判定取组内首份考勤的较早快照 vs 末份考勤的较晚快照；区间 = 首份 start_time → 末份 end_time；有效忽略名单 = 末份考勤的 ignored；原单份不单独计入任何统计
- 门阀归属取后表（退盟者取前表）；「无门阀」独立分组
- 忽略名单为考勤级：被忽略门阀成员不计出勤/缺勤/应参与次数，新人/退盟名单同样过滤
- 成员出勤率 = 出勤次数 ÷ 应参与次数（按 member_id 累计，改名合并后历史跟随）
- 门阀/全盟赛季与阶段出勤率 = 范围内各次考勤出勤率简单平均（门阀仅对 eligible>0 的考勤取平均）
- 门阀平均增加战功 = 本次出勤成员增量平均（缺勤不计入）
- 筛选归属：考勤整个区间 [start_time, end_time] 落入筛选范围才计入
- 新建考勤默认忽略名单 = 该同盟最近一次考勤的忽略名单（派生，不另存）