export declare const SAVE_VERSION: number;
export declare const CHECKIN_TABLE: number[];
export declare const AD_DAILY_LIMIT: number;
export declare const AD_REWARD_COINS: number;
export declare const SAVE_MAX_BYTES: number;
export declare function beijingDay(date: Date): string;
export declare function isConsecutive(prevDay: string | null | undefined, today: string): boolean;
export declare function nextCheckin(
  prev: { day: string | null; streak: number; coins: number } | null | undefined, today: string,
): { day: string; streak: number; coins: number };
export declare function validateState(state: unknown): 'SAVE_INVALID' | 'SAVE_TOO_LARGE' | null;
