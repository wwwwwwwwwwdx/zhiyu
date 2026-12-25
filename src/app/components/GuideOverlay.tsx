import { useEffect, useState } from 'react';
import type { Engine, Snapshot } from '../../engine/core/types';
import { track } from '../analytics/tracker';
import { cyclingProgress } from '../nextGoal';

type Step = 0 | 1 | 2 | 3 | 4;

interface Props {
  engine: Engine;
  snapshot: Snapshot;
  onChanged: () => void;
  onOpenShop: () => void;
}

// 引导中途刷新页面时，从上一次真实引擎状态接着走，不退回第一步
function initialStep(s: Snapshot): Step {
  if (s.guideDone) return 4;
  if (s.fishes.length > 0) return 3;
  if (s.nitrogenEstablished) return 2;
  if (s.cycling) return 1;
  return 0;
}

interface StepContent {
  title: string;
  cue: string; // 一句话指路：这一刻唯一要做的事
  body: string;
  action?: () => void;
  actionText?: string;
}

// 新手引导：开缸养水 → 放第一条鱼 → 第一次喂食
export default function GuideOverlay({ engine, snapshot, onChanged, onOpenShop }: Props) {
  const [step, setStep] = useState<Step>(() => initialStep(snapshot));

  // 依据引擎状态自动推进
  useEffect(() => {
    if (step === 1 && snapshot.nitrogenEstablished) setStep(2);
    if (step === 2 && snapshot.fishes.length > 0) setStep(3);
  }, [step, snapshot]);

  if (snapshot.guideDone) return null;

  const content: Record<Step, StepContent> = {
    0: {
      title: '欢迎来到知鱼',
      cue: '现在只需点「开始养水」',
      body: '新缸不能直接放鱼，先让过滤器运转、培养硝化细菌，这一步叫"养水"。',
      actionText: '开始养水',
      action: () => { track('cycling_start'); engine.startCycling(); onChanged(); setStep(1); },
    },
    1: {
      title: '养水中',
      cue: '等待进度走满，暂时不用操作',
      body: '硝化细菌正在建立，氨氮会先升高再被分解。进度走满时会自动进入下一步。',
    },
    2: {
      title: '硝化系统已建立',
      cue: '点「去商店」，挑一条鱼「带回家」',
      body: '商店会高亮提示怎么选。带第一条鱼回缸后，引导会自动继续。',
      actionText: '去商店',
      action: () => { onOpenShop(); },
    },
    3: {
      title: '鱼入缸了',
      cue: '点「喂食」，给它第一顿饭',
      body: '它现在有点饿。喂完这一步，底部操作坞就会打开，以后随时能来陪它。',
      actionText: '喂食',
      action: () => {
        engine.feed(1);
        onChanged();
        setStep(4);
      },
    },
    4: {
      title: '引导完成',
      cue: '点「知道了」，开启自由探索',
      body: '喂食、换水、逛商店都在底部操作坞；左上角会常驻「下一步」和收集进度。',
      actionText: '知道了',
      action: () => {
        track('guide_complete');
        engine.completeGuide();
        onChanged();
      },
    },
  };

  const item = content[step];
  const progressPct = Math.round(cyclingProgress(snapshot) * 100);

  return (
    <>
      <style>{`
        .guide-card {
          position: absolute; left: 50%; bottom: 40px; transform: translateX(-50%);
          z-index: 3; width: min(420px, calc(100% - 32px));
          padding: 18px 22px 20px; border-radius: 18px;
          animation: guide-in .4s ease both;
        }
        @keyframes guide-in { from { opacity: 0; transform: translate(-50%, 12px); } to { opacity: 1; transform: translate(-50%, 0); } }
        .guide-step-line {
          display: flex; align-items: center; justify-content: space-between;
          font-size: 11px; letter-spacing: .12em; color: var(--ink-faint);
          margin-bottom: 8px;
        }
        .guide-cue {
          display: inline-flex; align-items: center; gap: 6px;
          font-size: 12.5px; font-weight: 600; color: var(--jade-700);
          margin-bottom: 8px;
        }
        .guide-cue::before {
          content: ''; width: 6px; height: 6px; border-radius: 50%;
          background: var(--jade-500); flex: none;
          animation: guide-pulse 1.8s ease-in-out infinite;
        }
        @keyframes guide-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .45; transform: scale(.75); } }
        .guide-action-row { display: flex; align-items: center; gap: 12px; }
        .guide-primary { animation: guide-btn 2.2s ease-in-out infinite; }
        @keyframes guide-btn {
          0%, 100% { box-shadow: 0 0 0 0 rgba(95, 133, 116, .35); }
          50% { box-shadow: 0 0 0 7px rgba(95, 133, 116, 0); }
        }
        .guide-progress {
          height: 6px; border-radius: 3px; overflow: hidden;
          background: rgba(var(--paper-rgb), 0.65);
          border: 1px solid rgba(var(--line-rgb), 0.1);
          margin: 0 0 14px;
        }
        .guide-progress i {
          display: block; height: 100%; border-radius: 3px;
          background: linear-gradient(90deg, var(--jade-400), var(--jade-600));
          transition: width .45s ease;
        }
        .guide-skip {
          border: 0; background: transparent; cursor: pointer; padding: 6px 2px;
          font-family: inherit; font-size: 12px; color: var(--ink-soft);
          opacity: .7; transition: opacity .2s ease;
        }
        .guide-skip:hover { opacity: 1; }
        @media (max-width: 600px) {
          .guide-card { bottom: 24px; padding: 16px 18px 18px; }
        }
      `}</style>
      <div className="glass guide-card" aria-live="polite">
        <div className="guide-step-line">
          <span>新手引导 · {step + 1} / 5</span>
          <span>{step === 4 ? '即将完成' : '照着做就好'}</span>
        </div>
        <div style={{ fontSize: 15, marginBottom: 6, fontWeight: 600 }}>{item.title}</div>
        <div className="guide-cue">{item.cue}</div>
        <p style={{ fontSize: 13, color: 'var(--ink-soft)', margin: '0 0 14px', lineHeight: 1.6 }}>{item.body}</p>
        {step === 1 && (
          <div className="guide-progress" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${progressPct}%` }} />
          </div>
        )}
        <div className="guide-action-row">
          {item.action && (
            <button className="btn btn-primary guide-primary" onClick={item.action}>
              {item.actionText}
            </button>
          )}
          <button className="guide-skip" onClick={() => { engine.completeGuide(); onChanged(); }}>跳过引导</button>
        </div>
        <div style={{ marginTop: 14, display: 'flex', gap: 5 }} aria-hidden="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              style={{ width: 18, height: 3, borderRadius: 2, background: i <= step ? 'var(--jade-500)' : 'rgba(74,66,48,0.2)' }}
            />
          ))}
        </div>
      </div>
    </>
  );
}
