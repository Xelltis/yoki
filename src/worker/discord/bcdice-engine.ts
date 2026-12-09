// BCDice（npmのbcdice。RubyのBCDiceをJavaScriptにしたもの）を、Workerの中で動かす部分。
// 読み込むだけで数十msかかるので、bcdice.ts が、ダイスを振るときに初めて import() で読む（ほかの道の起動を重くしない）。
// ゲームシステムと、その文（日本語の表など）は、Viteが1つずつ別のファイルにまとめ、使うものだけを使うときに読む（import.meta.glob）
// LoaderはbcdiceのDynamicLoader（名前付きで読む。CommonJSのdefaultは、Viteの変換と本番の組み立てとで読め方が違うため）
import { DynamicLoader } from 'bcdice';

const DIR = '../../../node_modules/bcdice/lib/bcdice/';
const SYSTEMS = import.meta.glob('../../../node_modules/bcdice/lib/bcdice/game_system/*.js');
const I18N = import.meta.glob<Record<string, unknown>>('../../../node_modules/bcdice/lib/bcdice/i18n/*.json', { import: 'default' });

/**
 * ゲームシステムのファイルと文を、Viteがまとめたところから読むLoader。
 * 読むのは、BCDiceの一覧にあるゲームシステムと、その文として一覧にあるものだけ（無いIDは、Loaderが読む前に断る）
 */
export class WorkerLoader extends DynamicLoader {
  override async dynamicImportI18n(baseClassName: string, locale: string): Promise<Record<string, unknown>> {
    return I18N[DIR + 'i18n/' + baseClassName + '.' + locale + '.json']!();
  }

  override async dynamicImport(className: string): Promise<void> {
    await SYSTEMS[DIR + 'game_system/' + className + '.js']!();
  }
}
