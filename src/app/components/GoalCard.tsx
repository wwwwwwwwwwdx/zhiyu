import type { Snapshot } from '../../engine/core/types';
import { nextGoal, progressSummary, type GoalAction } from '../nextGoal';

interface Props {
  snapshot: Snapshot;
  onAction: (action: GoalAction) => void;
}

// 常驻在主界面左上角的轻量目标入口：
// 显示「现在可以试试什么」+ 图鉴/成就进度，点一下直接到对应抽屉，不堆任务清单。
export default function GoalCard({ snapshot, onAction }: Props) {
  const goal = nextGoal(snapshot);
  const p = progressSummary(snapshot);
  const openCollection: GoalAction = { kind: 'openPanel', panel: 'collection', label: '看图鉴' };
  const pct = goal?.progress
    ? Math.round((goal.progress.current / Math.max(1, goal.progress.total)) * 100)
    : 0;

  return (
    <div className="goal-card glass">
      <div className="goal-head">
        <span>下一步 · 可以试试</span>
        <button className="goal-link" onClick={() => onAction(openCollection)}>看图鉴 →</button>
      </div>

      {goal ? (
        <>
          <div className="goal-title">{goal.title}</div>
          <div className="goal-desc">
            {goal.description}
            {goal.rewardCoins > 0 && <span className="goal-reward">+{goal.rewardCoins} 金币</span>}
          </div>
          {goal.progress && (
            <div className="goal-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${pct}%` }} />
            </div>
          )}
        </>
      ) : (
        <>
          <div className="goal-title">全部成就已达成</div>
          <div className="goal-desc">自在观鱼，慢慢收集余下的惊喜</div>
        </>
      )}

      <div className="goal-foot">
        <span className="goal-count">图鉴 {p.fish[0]}/{p.fish[1]} · 成就 {p.achievements[0]}/{p.achievements[1]}</span>
        {goal && goal.action.kind !== 'none' && (
          <button className="btn btn-sm goal-btn" onClick={() => onAction(goal.action)}>
            {goal.action.label}
          </button>
        )}
      </div>
    </div>
  );
}
