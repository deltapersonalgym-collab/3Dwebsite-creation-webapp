import { redirect } from 'next/navigation';

/** 管理画面のホスト名の入口。ログイン済みなら組織の画面、未ログインならログインへ（/app が振り分ける） */
export default function HomePage() {
  redirect('/app');
}
