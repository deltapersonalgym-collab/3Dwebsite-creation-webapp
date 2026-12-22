import { z } from './zod';
import { ID_PATTERN } from './ids';

export const ElementId = z.string().regex(ID_PATTERN, '要素IDの形式が不正です');
export const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, '色は #RRGGBB 形式で指定します');
export const ShortText = z.string().max(200);

/** 素材の参照。version を省略すると最新版を使う。 */
export const AssetRef = z.object({
  assetId: z.uuid(),
  version: z.number().int().positive().optional(),
});
export type AssetRef = z.infer<typeof AssetRef>;

export const Vec3 = z.tuple([
  z.number().min(-100).max(100),
  z.number().min(-100).max(100),
  z.number().min(-100).max(100),
]);
export type Vec3 = z.infer<typeof Vec3>;
