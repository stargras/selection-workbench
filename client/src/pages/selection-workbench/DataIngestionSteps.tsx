import { useState, useSyncExternalStore, type ReactNode } from 'react';

import { Button } from '@client/src/components/ui/button';
const logger = console;

import { dataIngestionBridge } from './data-ingestion-bridge';
import {
  buildIngestionSteps,
  shopAuthorized,
  type IngestionStep,
  type IngestionStepState,
} from './data-ingestion-model';
import { shopBrowserBridge } from './collector/shop-browser-bridge';
import type { ShopBrowserSnapshot } from './collector/shop-browser-types';

// 每步只显示真实 key/state 对应的短状态，不展开模型里的解释长句。
const STEP_SHORT_STATES: Record<string, Record<IngestionStepState, string>> = {
  service: { pending: '未连接', active: '检查中', done: '已连接', failed: '未连接', cancelled: '未连接' },
  connect: { pending: '未连接', active: '连接中', done: '已连接', failed: '未连接', cancelled: '未连接' },
  authorize: { pending: '未授权', active: '待确认', done: '已授权', failed: '未授权', cancelled: '未授权' },
  collect: { pending: '未采集', active: '采集中', done: '已采集', failed: '失败', cancelled: '已取消' },
  load: { pending: '未载入', active: '载入中', done: '已载入', failed: '未载入', cancelled: '未载入' },
};

const badgeText = (step: IngestionStep): string =>
  STEP_SHORT_STATES[step.key]?.[step.state] ?? '';

// 只触发原有按钮/动作，不新增 HTTP、不自动授权、不绕过采集表单校验。
const clickById = (id: string): void => {
  const element = document.getElementById(id);
  if (element instanceof HTMLElement) element.click();
};

// 滚动并聚焦现有采集表单（保留 page/category/window 校验由表单自身执行）。
const focusCollectForm = (): void => {
  const form = document.querySelector<HTMLElement>('.shop-browser-form');
  if (!form) return;
  form.scrollIntoView({ block: 'start' });
  const field = form.querySelector<HTMLElement>('select, input');
  field?.focus();
};

const DataIngestionSteps = () => {
  // 步骤按钮的真实失败原因也内联可见，不只写日志。
  const [actionError, setActionError] = useState('');
  const runShopAction = (label: string, action: () => Promise<void>): void => {
    setActionError('');
    void action().catch((error: unknown) => {
      logger.error(label, error);
      setActionError(
        error instanceof Error && error.message.trim()
          ? error.message
          : `${label}。`,
      );
    });
  };
  const shop = useSyncExternalStore(
    shopBrowserBridge.subscribe,
    shopBrowserBridge.getSnapshot,
    shopBrowserBridge.getSnapshot,
  );
  const ingestion = useSyncExternalStore(
    dataIngestionBridge.subscribe,
    dataIngestionBridge.getSnapshot,
    dataIngestionBridge.getSnapshot,
  );
  const steps = buildIngestionSteps(shop, ingestion);
  // 失败/取消原因独立成条，不塞回步骤说明。
  const collectFailure =
    ingestion.branch === 'collect' &&
    (ingestion.phase === 'failed' || ingestion.phase === 'cancelled') &&
    Boolean(ingestion.message);

  const status = shop.status;
  const shopName = (status?.shopName ?? '').trim();
  const busy = shop.busy !== null;
  const canConfirm = Boolean(
    shop.connected &&
      shop.supported &&
      status?.state === 'detected' &&
      shopName &&
      !shop.stale &&
      !busy,
  );
  const authorized = shopAuthorized(shop);

  const actionsFor = (
    step: IngestionStep,
    snapshot: ShopBrowserSnapshot,
  ): ReactNode => {
    switch (step.key) {
      case 'service':
        if (snapshot.connected) return null;
        return (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => clickById('collector-desktop-download')}
            >
              下载安装包
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={snapshot.checking}
              onClick={() => clickById('collector-connect')}
            >
              检查连接
            </Button>
          </>
        );
      case 'connect':
        if (!snapshot.connected)
          return (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => clickById('collector-pair')}
            >
              连接本机服务
            </Button>
          );
        return (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!snapshot.supported || busy}
              onClick={() =>
                runShopAction('打开罗盘官方登录窗口失败', () =>
                  shopBrowserBridge.open(),
                )
              }
            >
              打开罗盘官方登录窗口
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => clickById('collector-connect')}
            >
              刷新连接
            </Button>
          </>
        );
      case 'authorize':
        if (!snapshot.connected) return null;
        return (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!snapshot.supported || busy}
              onClick={() =>
                runShopAction('刷新店铺状态失败', () =>
                  shopBrowserBridge.refresh(),
                )
              }
            >
              检查店铺授权状态
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canConfirm}
              onClick={() =>
                runShopAction('授权店铺失败', () => shopBrowserBridge.confirm())
              }
            >
              授权当前店铺
            </Button>
          </>
        );
      case 'collect':
        if (snapshot.busy === 'collect')
          return (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => shopBrowserBridge.cancelCollect()}
            >
              取消等待
            </Button>
          );
        return (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!authorized || busy}
            onClick={focusCollectForm}
          >
            设置统计窗口与类目
          </Button>
        );
      case 'load':
        if (ingestion.phase === 'failed' || ingestion.phase === 'cancelled')
          return (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={focusCollectForm}
              >
                重新采集
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => clickById('data-source-csv')}
              >
                改用 CSV 导入
              </Button>
            </>
          );
        return null;
      default:
        return null;
    }
  };

  return (
    <section className="data-ingestion" aria-labelledby="data-ingestion-title">
      <div className="data-ingestion-head">
        <h3 id="data-ingestion-title">数据接入</h3>
      </div>
      <ol className="data-ingestion-steps">
        {steps.map((step) => {
          const actions = actionsFor(step, shop);
          return (
            <li
              key={step.key}
              className="data-ingestion-step"
              data-state={step.state}
              data-step={step.key}
            >
              <div className="data-ingestion-step-head">
                <span className="data-ingestion-label">{step.label}</span>
                <span
                  className="data-ingestion-badge"
                  data-state={step.state}
                >
                  {badgeText(step)}
                </span>
              </div>
              {actions ? (
                <div className="data-ingestion-actions">{actions}</div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {collectFailure ? (
        <p className="note" role="alert" data-error="true">
          {ingestion.message}
        </p>
      ) : null}
      {actionError ? (
        <p className="note" role="alert" data-error="true">
          {actionError}
        </p>
      ) : null}
    </section>
  );
};

export default DataIngestionSteps;
