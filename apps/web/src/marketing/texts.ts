/**
 * Texts of the public pages. Kept apart from the texts of the app, which every screen loads.
 *
 * Everything under a key `heading` or inside `names` is set in the headline typefaces, which hold only
 * these characters: run `pnpm fonts:build` after changing one (headline-fonts.test.ts).
 */
import type { UiLocale } from '@/i18n/locales';
import { defineMessages, type Tree } from '@/i18n/messages/define';

const WRITTEN = defineMessages({
  ja: {
    meta: {
      title: '3Dのサイトをブラウザでつくる',
      description:
        '文章と画像を入れると、動く3Dのサイトになります。3Dモデルは要りません。1サイトまで無料で公開できます。',
    },
    header: {
      home: 'voxigonのトップページ',
      pages: 'ページ',
      menu: 'メニュー',
      templates: 'テンプレート',
      pricing: '料金',
      language: '言語',
      login: 'ログイン',
      start: '無料で始める',
      /** The button of the header, which has little room on a phone */
      toWorkspace: 'ワークスペース',
      workspace: 'ワークスペースを開く',
      skip: '本文へ移動',
    },
    stage: {
      heading: '3Dのサイトを、\nブラウザでつくる。',
      sub: '3Dモデルがなくても、画像と内蔵の立体から始められます。',
      alt: '2つに割れた黒い球体。回すための3本の輪が付いている',
      turn: '輪をつかむと回せます',
      material: '材質',
      caption: 'いま見ていたページは、エディターで開いています。',
      captionText:
        '見出しを打ち替えたり、輪をつかんで立体を回したりしてみてください。変更はこのブラウザの中だけに残ります。',
      keep: 'この続きから始める',
      editor: 'voxigonのエディター',
      skipEditor: 'エディターの次へ進む',
      openEditor: 'エディターを試す',
      loading: 'エディターを用意しています',
      /** In place of the texts above where the AI builds the site */
      brief: {
        heading: '言葉でつくる、\n3Dのサイト。',
        sub: '業種と、見た人にしてほしいことを書いてください。構成、文章、3Dまで、AIがまとめて作ります。',
        ask: 'どんなサイトを作りますか',
        placeholder: '例：木の家具に囲まれた小さなカフェ。近所の人に、席を予約してほしい。',
        send: 'サイトを作る',
        title: '言葉でつくる、3Dのサイト',
        description:
          '業種と伝えたいことを書くと、AIがページの構成、文章、3Dまで作ります。できたサイトは、言葉でも手でも直せます。1サイトまで無料で公開できます。',
      },
    },
    editor: {
      phone: {
        heading: 'スマートフォンでも、\n編集できます。',
        text: '立体は1本の指で動かし、2本の指で近づけます。文字も色も同じ画面で変えられます。登録しなくても試せます。',
      },
      wide: {
        heading: 'ページの上で、\nそのまま編集できます。',
        text: '文字はその場で打ち替え、立体はつかんで動かします。登録しなくても試せます。',
      },
      alt: 'エディターの画面。3Dの缶を選んでいて、動かすための矢印が出ている。',
    },
    site: {
      home: 'トップ',
      signup: '申し込み',
      heading: 'このページで試せること',
      items: {
        words: {
          heading: '見出しを打ち替える',
          body: '見出しをダブルクリックすると、その場で入力できます。',
        },
        object: {
          heading: '立体を動かす',
          body: '黒い立体をつかんで動かします。向きと大きさは、下の帯で切り替えます。',
        },
        material: {
          heading: '材質と光を替える',
          body: '立体を選ぶと、右の欄に材質が{materials}種類並びます。光は3Dの設定から選びます。',
        },
      },
      name: 'お名前',
      email: 'メールアドレス',
      send: '申し込む',
      sent: '申し込みを受け付けました。',
    },
    templates: {
      heading: '完成したページを選んで、\n中身を入れ替える。',
      text: '3Dの場面、文章の並び、問い合わせのページまでできています。',
      open: 'このテンプレートを開く',
      company: 'あなたの会社',
      view: '{name}の最初の画面',
      names: {
        launch: '製品の発表',
        story: '仕組みの説明',
        app: 'アプリ',
        shop: 'お店と商品',
        studio: '制作会社',
        corporate: '会社案内',
        showroom: '展示室',
        event: 'イベント',
      },
      about: {
        launch: '暗い舞台に製品を1つ。光だけで形を見せます。',
        story: 'スクロールすると製品が上下に分かれ、中の部品を順に説明します。',
        app: '宙に浮いたスマートフォンに、アプリの画面を映します。',
        shop: '商品を丸い台に並べます。箱と缶の絵柄は、手元の画像に替えられます。',
        studio: '大きな立体を1つ浮かべ、その下に事例を並べます。',
        corporate: '建物の模型を入口に、事業と会社概要をまとめます。',
        showroom: '台の上の作品を選ぶと、その説明へ移ります。',
        event: '明るい表紙に、日程、会場、申し込みを載せます。',
      },
    },
    pictures: {
      heading: '手元の画像を、\n3Dの中へ。',
      text: '1枚選ぶと、スマートフォン、ノートPC、額、缶に入ります。画像はこの端末から出ません。',
      choose: '画像を選ぶ',
      again: '別の画像にする',
      failed: 'この画像は開けませんでした。PNG、JPEG、WebPのどれかを選んでください。',
      no3d: 'このブラウザでは3Dを表示できないため、画像を入れられません。',
      alt: '同じ画像が入ったスマートフォン、ノートPC、額、缶の立体',
      steps: {
        laptop: {
          heading: 'ふたは、スクロールで開く。',
          text: '立体の場所、向き、開き具合を、文章の段ごとに決められます。その間の動きは自動でつながります。',
        },
        frame: {
          heading: '額に入れて、掛ける。',
          text: '写真は額へ、告知はポスターへ。大きさと傾きは、画面の上でつかんで決めます。',
        },
        can: {
          heading: '材質で、光り方が変わる。',
          text: 'クロムは鋭く、布は柔らかく光ります。材質は{materials}種類、画像を貼れる立体は{printable}種類あります。',
        },
      },
    },
    publishing: {
      heading: '文字が先に出て、\n3Dは後から動く。',
      text: '公開したページは、文章と静止画だけで読み始められます。3Dは裏で読み込み、用意ができると静止画と替わります。動かせない端末には、静止画のまま届きます。',
      still: '{seconds}秒後',
      stillText: '文字と静止画がそろう',
      live: 'その後',
      liveText: '静止画が3Dに替わり、動き出す',
      before: '3Dより先に届くデータ',
      after: '後から届く3Dの部品',
      kilobytes: '{n} KB',
      conditions:
        'テンプレート「{template}」を公開して測定。スマートフォンの画面幅、下り{down}Mbps・往復{rtt}ミリ秒の回線、処理速度を{cpu}分の1に制限したChrome。{date}、{runs}回の中央値。',
    },
    operations: {
      heading: '公開した後の仕事も、\nここで済む。',
      items: {
        approval: {
          title: '承認',
          text: '公開の前に、決めた人の確認を通せます。承認の後で中身が変わると、承認は取り直しになります。',
        },
        history: {
          title: '履歴',
          text: '公開した版は残るので、前の版に戻せます。編集中の変更は、公開するまで外に出ません。',
        },
        languages: {
          title: '3つの言語',
          text: '日本語、英語、韓国語を1つのサイトで持てます。原文を直すと、直す訳に印が付きます。',
        },
        domain: {
          title: '独自ドメイン',
          text: '持っているドメインで公開できます。証明書の取得と更新は自動です。',
        },
        forms: {
          title: '問い合わせ',
          text: '届いた問い合わせを一覧で読めます。通知のメールが届かなくても、記録は残ります。',
        },
        search: {
          title: '検索と共有',
          text: '検索結果に出る題名と説明を、ページごとに決められます。共有の画像には3Dの静止画が入ります。',
        },
        roles: {
          title: '役割',
          text: '編集する人、承認する人、公開する人、見るだけの人。できることを分けられます。',
        },
        export: {
          title: '書き出し',
          text: 'サイト、素材、問い合わせを、まとめてZIPで持ち出せます。',
        },
      },
      note: '独自ドメインと3つの言語はPersonal以上、承認はTeam以上のプランで使えます。',
    },
    plans: {
      heading: '1サイトまでは、無料。',
      text: '独自ドメインを使うときや、サイトが増えたときに、上のプランへ替えてください。',
      compare: 'プランを比べる',
      who: {
        free: '試すとき、サイトが1つで足りるときに。',
        personal: '自分の店や作品を、独自ドメインで。',
        team: '何人かで作り、承認してから公開する会社に。',
        enterprise: '上限や契約の条件を、個別に決めたいときに。',
      },
      start: '無料で始める',
      choose: '{plan}で始める',
      contact: '相談する',
      interval: '支払い方',
      month: '月払い',
      year: '年払い',
      yearly: '年払いは{perMonth}',
      included: 'どのプランでも使えるもの',
      includedItems: {
        editor: 'エディターのすべての機能',
        templates: '{templates}種類のテンプレート',
        objects: '内蔵の立体{objects}種類と、材質{materials}種類',
        fonts: '日本語、英語、韓国語の書体',
        forms: '問い合わせフォーム',
        history: '版の履歴と復元',
        https: 'HTTPSでの公開',
        twoFactor: '2段階認証',
      },
      table: 'プランごとの違い',
      rows: {
        sites: 'サイト',
        customDomains: '独自ドメイン',
        members: 'メンバー',
        storageMb: '素材の容量',
        languages: '1サイトの言語',
        ai: '1か月のAIの利用',
        badge: '「Made with voxigon」の表示',
        approvals: '公開前の承認',
        auditLog: '監査履歴',
        extensions: '拡張機能',
      },
      yes: 'あり',
      no: 'なし',
      from: '{n}から',
    },
    pricingPage: {
      title: '料金',
      description:
        '1サイトまで無料。独自ドメインはPersonal、承認はTeamから。4つのプランの料金と上限を比べられます。',
      heading: '料金',
      text: '1サイトまでは無料で公開できます。独自ドメインやサイトの追加が要るときに、上のプランへ替えられます。',
      questions: {
        change: {
          q: 'プランはいつでも替えられますか',
          a: '替えられます。上のプランへはその場で替わり、残りの期間の差額だけを支払います。下のプランへは、支払い済みの期間が終わってから替わります。',
        },
        over: {
          q: '上限に達するとどうなりますか',
          a: 'その項目を新しく増やせなくなります。公開中のサイトはそのまま表示され、編集も続けられます。',
        },
        cancel: {
          q: '解約したらサイトはどうなりますか',
          a: '支払い済みの期間が終わるまで、そのまま使えます。その後は、Freeプランで公開を続けるか、利用をやめるかを選べます。Freeプランの上限を超えている場合は、先に減らしてください。',
        },
        pay: {
          q: '支払い方法は何がありますか',
          a: 'クレジットカードです。領収書は管理画面から受け取れます。Enterpriseの支払い方法は、相談のうえで決めます。',
        },
        ai: {
          q: 'AIの利用額は何を表しますか',
          a: '下書きや修正案をAIに頼むたびに、かかった分が引かれます。上限に達すると翌月まで頼めなくなり、追加の請求はありません。',
        },
      },
    },
    enterprise: {
      title: 'Enterpriseの相談',
      description:
        'サイトやメンバーの数がTeamプランの上限を超えるときや、契約の条件を個別に決めたいときの相談窓口です。',
      heading: 'Enterpriseの相談',
      text: 'サイトやメンバーの数がTeamプランの上限を超えるときや、契約の条件を個別に決めたいときに、ご相談ください。',
      contents: 'Enterpriseに含まれるもの',
      contentsNote: '数は目安です。上限と料金は、相談のうえで契約ごとに決めます。',
      form: {
        company: '会社名・団体名',
        name: 'お名前',
        email: 'メールアドレス',
        message: '相談の内容',
        messageHint:
          'サイトやメンバーの数、使い始めたい時期など、分かっていることを書いてください。',
        submit: '相談を送る',
        pending: '送信しています',
        /** {privacy} is a link */
        use: '入力した内容は、この相談への返信と契約の準備に使い、送信から{days}日後に削除します。個人情報の扱いは、{privacy}で確認できます。',
        sent: '相談を受け付けました',
        sentText:
          '返信は{email}に送ります。届かないときは、迷惑メールのフォルダーも確かめてください。',
        failed: '送信できませんでした。もう一度送ってください。',
      },
    },
    faq: {
      heading: 'よくある質問',
      items: {
        model: {
          q: '3Dモデルを持っていなくても作れますか',
          a: '作れます。内蔵の立体が{objects}種類あり、そのうち{printable}種類には手元の画像を貼れます。GLB形式のモデルがあれば、読み込んで使えます。',
        },
        phone: {
          q: 'スマートフォンではどう見えますか',
          a: 'カメラの位置と距離を、PCとは別に決められます。3Dを動かせない端末には、同じ構図の静止画が出ます。',
        },
        speed: {
          q: '3Dを入れると重くなりませんか',
          a: '3Dは、文章が読めるようになってから読み込みます。画面の外にある間は止まり、動きが遅い端末では細かさを自動で下げます。',
        },
        move: {
          q: '今のサイトから移せますか',
          a: '自動で取り込む機能はありません。文章と画像を入れ直してから、ドメインの向き先を変えます。',
        },
        leave: {
          q: 'やめるときに、データを持ち出せますか',
          a: '持ち出せます。サイトの内容、素材、届いた問い合わせをZIPで書き出せます。',
        },
      },
    },
    closing: {
      heading: '次は、あなたのページを。',
      alt: '2つに割れた白い球体。スクロールすると、合わさってひとつになる',
      text: 'アカウントを作らなくても、エディターを試せます。',
    },
    demo: {
      bar: 'テンプレート「{name}」',
      use: 'このテンプレートで始める',
      back: 'テンプレートの一覧へ戻る',
    },
    legal: {
      terms: {
        heading: '利用規約',
        description: 'voxigonを利用する条件。',
        article: '第{n}条　{title}',
      },
      privacy: {
        heading: 'プライバシーポリシー',
        description: 'voxigonで扱う個人情報の内容、目的、委託先、保存する期間。',
        article: '{n}. {title}',
      },
      disclosure: {
        heading: '特定商取引法に基づく表記',
        description: 'voxigonの販売業者、料金、支払い、解約についての表記。',
        article: '{title}',
      },
      since: '{date}制定',
    },
    footer: {
      pages: 'フッター',
      enterprise: 'Enterpriseの相談',
      terms: '利用規約',
      privacy: 'プライバシーポリシー',
      legal: '特定商取引法に基づく表記',
    },
  },
  en: {
    meta: {
      title: 'Build your website in 3D',
      description:
        'Add your words and pictures and get a website with real 3D in motion. No 3D model needed. Publish one site for free.',
    },
    header: {
      home: 'voxigon start page',
      pages: 'Pages',
      menu: 'Menu',
      templates: 'Templates',
      pricing: 'Pricing',
      language: 'Language',
      login: 'Log in',
      start: 'Start for free',
      toWorkspace: 'Workspace',
      workspace: 'Open workspace',
      skip: 'Skip to content',
    },
    stage: {
      heading: 'Build your\nwebsite in 3D.',
      // The joiner keeps the word together on phones
      sub: 'Start with pictures and built-\u2060in shapes.\nYou don’t need a 3D model.',
      alt: 'A black sphere split in two, with three rings around it for turning',
      turn: 'Drag a ring to turn it',
      material: 'Material',
      caption: 'The page you just saw is open in the editor.',
      captionText:
        'Retype the headline, or drag a ring to turn the shape. Your changes stay in this browser.',
      keep: 'Keep going from here',
      editor: 'The voxigon editor',
      skipEditor: 'Skip the editor',
      openEditor: 'Try the editor',
      loading: 'Getting the editor ready',
      brief: {
        heading: 'Describe it.\nGet a 3D website.',
        sub: 'Say what your business is and what visitors should do. The AI makes the pages, the text and the 3D.',
        ask: 'What site do you want to make?',
        placeholder:
          'Example: A small café full of wooden furniture. Neighbors should book a table.',
        send: 'Make the site',
        title: 'Describe it. Get a 3D website',
        description:
          'Write what your business is, and the AI makes the pages, the text and the 3D. Change the result in words or by hand. One site is free to publish.',
      },
    },
    editor: {
      phone: {
        heading: 'Edit on your phone, too.',
        text: 'Move a shape with one finger, pinch to bring it closer. Text and colors change on the same screen. You can try it without an account.',
      },
      wide: {
        heading: 'Edit right on the page.',
        text: 'Retype words where they stand. Take hold of a shape and move it. You can try it without an account.',
      },
      alt: 'The editor with a 3D can selected and arrows around it for moving it.',
    },
    site: {
      home: 'Home',
      signup: 'Sign up',
      heading: 'Things to try on this page',
      items: {
        words: {
          heading: 'Retype the headline',
          body: 'Double-click it and type where it stands.',
        },
        object: {
          heading: 'Move the shape',
          body: 'Take hold of the black shape and drag it. The bar below it switches to turning and sizing.',
        },
        material: {
          heading: 'Change material and light',
          body: 'Select the shape, and {materials} materials appear on the right. The light is in the settings of the 3D scene.',
        },
      },
      name: 'Name',
      email: 'Email',
      send: 'Sign up',
      sent: 'You are signed up.',
    },
    templates: {
      heading: 'Pick a finished page.\nMake it yours.',
      text: 'The 3D scene, the order of the text and the contact page are already there.',
      open: 'Open this template',
      company: 'Your company',
      view: 'First screen of {name}',
      names: {
        launch: 'Product launch',
        story: 'How it works',
        app: 'App',
        shop: 'Shop',
        studio: 'Studio',
        corporate: 'Company',
        showroom: 'Showroom',
        event: 'Event',
      },
      about: {
        launch: 'One product on a dark stage, shaped by light alone.',
        story: 'Scroll, and the product comes apart. Each part gets its own explanation.',
        app: 'Your app, on phones that float in front of the page.',
        shop: 'Goods on a round stand. The box and the can take your own artwork.',
        studio: 'One large sculpture, with your work listed below it.',
        corporate: 'A model building leads in to your services and company facts.',
        showroom: 'Pieces on plinths. Choose one to read about it.',
        event: 'A bright cover with the dates, the venue and a way to register.',
      },
    },
    pictures: {
      heading: 'Your pictures,\ninside the 3D.',
      text: 'Choose one and see it on a phone, a laptop, in a frame and around a can. It stays on your device.',
      choose: 'Choose a picture',
      again: 'Use another picture',
      failed: 'This picture could not be opened. Choose a PNG, JPEG or WebP file.',
      no3d: 'This browser cannot show 3D, so your picture cannot be placed in it.',
      alt: 'A phone, a laptop, a picture frame and a can in 3D, all with the same picture on them',
      steps: {
        laptop: {
          heading: 'The lid opens as you scroll.',
          text: 'For each section, set where an object stands, how it is turned and how far it is open. The movement in between is filled in for you.',
        },
        frame: {
          heading: 'Framed and hung.',
          text: 'Photos go into a frame, announcements onto a poster. Take hold of them on the canvas to set their size and tilt.',
        },
        can: {
          heading: 'The finish decides how it shines.',
          text: 'Chrome catches the light sharply, fabric softly. There are {materials} finishes, and {printable} of the built-in shapes take a picture.',
        },
      },
    },
    publishing: {
      heading: 'Words first.\nThen the 3D moves.',
      text: 'Visitors can start reading with the text and a still picture. The 3D loads behind it and takes over when it is ready. Devices that can’t run it keep the still.',
      still: 'After {seconds} seconds',
      stillText: 'the words and a still picture are there',
      live: 'Then',
      liveText: 'the 3D takes over and starts to move',
      before: 'Arrives before the 3D',
      after: 'Follows for the 3D',
      kilobytes: '{n} KB',
      conditions:
        'Measured on the published template “{template}” in Chrome at phone width, on a connection with {down} Mbps down and {rtt} ms round trip, with the processor slowed down {cpu} times. Median of {runs} runs, {date}.',
    },
    operations: {
      heading: 'The work after launch,\nin the same place.',
      items: {
        approval: {
          title: 'Approval',
          text: 'Have someone check a page before it goes live. If the content changes after that, it needs a new approval.',
        },
        history: {
          title: 'History',
          text: 'Published versions are kept, so you can go back to one. Edits stay private until you publish them.',
        },
        languages: {
          title: 'Three languages',
          text: 'Keep Japanese, English and Korean in one site. Change the original, and the translations to update are marked.',
        },
        domain: {
          title: 'Your own domain',
          text: 'Publish on a domain you own. Certificates are issued and renewed for you.',
        },
        forms: {
          title: 'Inquiries',
          text: 'Read what people send you in one list. It is kept even if the notification email never arrives.',
        },
        search: {
          title: 'Search and sharing',
          text: 'Set the title and description that search results show for each page. Shared links carry a still of your 3D.',
        },
        roles: {
          title: 'Roles',
          text: 'Some people edit, some approve, some publish, some only look. Decide who can do what.',
        },
        export: {
          title: 'Export',
          text: 'Take your sites, files and inquiries with you as a ZIP file.',
        },
      },
      note: 'Your own domain and three languages come with Personal and higher, approval with Team and higher.',
    },
    plans: {
      heading: 'One site is free.',
      text: 'Move up when you need your own domain or a second site.',
      compare: 'Compare the plans',
      who: {
        free: 'To try it, or to run a single site.',
        personal: 'Your shop or your work, on your own domain.',
        team: 'For companies that build together and approve before publishing.',
        enterprise: 'For other limits or your own contract terms.',
      },
      start: 'Start for free',
      choose: 'Start with {plan}',
      contact: 'Talk to us',
      interval: 'Payment',
      month: 'Monthly',
      year: 'Yearly',
      yearly: '{perMonth}, paid yearly',
      included: 'In every plan',
      includedItems: {
        editor: 'Everything in the editor',
        templates: '{templates} templates',
        objects: '{objects} built-in shapes and {materials} materials',
        fonts: 'Typefaces for Japanese, English and Korean',
        forms: 'Contact forms',
        history: 'Version history and restore',
        https: 'Publishing over HTTPS',
        twoFactor: 'Two-factor login',
      },
      table: 'What differs between the plans',
      rows: {
        sites: 'Sites',
        customDomains: 'Your own domains',
        members: 'Members',
        storageMb: 'Storage for files',
        languages: 'Languages per site',
        ai: 'AI per month',
        badge: '“Made with voxigon” on pages',
        approvals: 'Approval before publishing',
        auditLog: 'Audit log',
        extensions: 'Extensions',
      },
      yes: 'Yes',
      no: 'No',
      from: 'from {n}',
    },
    pricingPage: {
      title: 'Pricing',
      description:
        'One site is free. Your own domain comes with Personal, approval with Team. Compare the price and limits of four plans.',
      heading: 'Pricing',
      text: 'You can publish one site for free. Move up when you need your own domain or more sites.',
      questions: {
        change: {
          q: 'Can I change my plan at any time?',
          a: 'Yes. A higher plan starts at once, and you pay only the difference for the rest of the period. A lower plan starts when the period you paid for ends.',
        },
        over: {
          q: 'What happens when I reach a limit?',
          a: 'You can’t add more of that item. Published sites stay online, and you can keep editing them.',
        },
        cancel: {
          q: 'What happens to my site if I cancel?',
          a: 'Everything keeps working until the period you paid for ends. After that you can stay online on the Free plan, or stop. If you use more than Free allows, reduce it first.',
        },
        pay: {
          q: 'How can I pay?',
          a: 'By credit card. Receipts are in your workspace. For Enterprise we agree on the payment together.',
        },
        ai: {
          q: 'What does the AI amount mean?',
          a: 'Each draft or suggestion you ask the AI for uses up part of it. When it is used up, you can ask again next month. You are never charged extra.',
        },
      },
    },
    enterprise: {
      title: 'Ask about Enterprise',
      description:
        'For more sites or members than the Team plan includes, or for individual contract terms.',
      heading: 'Ask about Enterprise',
      text: 'Contact us if you need more sites or members than the Team plan includes, or individual contract terms.',
      contents: 'What Enterprise includes',
      contentsNote:
        'These numbers are a starting point. We agree on limits and price in each contract.',
      form: {
        company: 'Company or organization',
        name: 'Your name',
        email: 'Email',
        message: 'What you need',
        messageHint:
          'Tell us what you know so far, such as the number of sites and members and when you want to start.',
        submit: 'Send inquiry',
        pending: 'Sending',
        use: 'We use what you enter to answer this inquiry and to prepare a contract, and delete it {days} days after you send it. The {privacy} says how we handle personal data.',
        sent: 'We received your inquiry',
        sentText:
          'We will reply to {email}. If you do not see the reply, check your spam folder too.',
        failed: 'Your inquiry was not sent. Send it again.',
      },
    },
    faq: {
      heading: 'Questions',
      items: {
        model: {
          q: 'Can I use it without a 3D model?',
          a: 'Yes. There are {objects} built-in shapes, and {printable} of them can carry your picture. If you have a model in GLB format, you can use that too.',
        },
        phone: {
          q: 'What does it look like on a phone?',
          a: 'You set the camera for phones separately. Devices that can’t run 3D show a still with the same framing.',
        },
        speed: {
          q: 'Won’t 3D make my page slow?',
          a: 'The 3D loads after the text can be read. It pauses while it is off screen, and lowers its detail on devices that can’t keep up.',
        },
        move: {
          q: 'Can I move my current site here?',
          a: 'There is no automatic import. You add your text and pictures again, then point your domain to the new site.',
        },
        leave: {
          q: 'Can I take my data with me?',
          a: 'Yes. You can export the content of your sites, your files and the inquiries you received as a ZIP file.',
        },
      },
    },
    closing: {
      heading: 'Your page is next.',
      alt: 'A white sphere split in two. The halves come together as you scroll',
      text: 'You can try the editor without an account.',
    },
    demo: {
      bar: 'Template “{name}”',
      use: 'Start with this template',
      back: 'Back to all templates',
    },
    legal: {
      terms: {
        heading: 'Terms of service',
        description: 'The conditions for using voxigon.',
        article: '{n}. {title}',
      },
      privacy: {
        heading: 'Privacy policy',
        description:
          'Which personal data voxigon handles, what for, who processes it and how long it is kept.',
        article: '{n}. {title}',
      },
      disclosure: {
        heading: 'Legal notice',
        description: 'Who sells voxigon, and how prices, payment and cancellation work.',
        article: '{title}',
      },
      since: 'In force since {date}',
    },
    footer: {
      pages: 'Footer',
      enterprise: 'Enterprise',
      terms: 'Terms of service',
      privacy: 'Privacy policy',
      legal: 'Legal notice',
    },
  },
  ko: {
    meta: {
      title: '브라우저에서 만드는 3D 웹사이트',
      description:
        '글과 이미지를 넣으면 움직이는 3D 웹사이트가 됩니다. 3D 모델은 필요 없습니다. 사이트 하나는 무료로 공개할 수 있습니다.',
    },
    header: {
      home: 'voxigon 첫 페이지',
      pages: '페이지',
      menu: '메뉴',
      templates: '템플릿',
      pricing: '요금',
      language: '언어',
      login: '로그인',
      start: '무료로 시작하기',
      toWorkspace: '워크스페이스',
      workspace: '워크스페이스 열기',
      skip: '본문으로 이동',
    },
    stage: {
      heading: '3D 웹사이트를\n브라우저에서 만드세요.',
      sub: '3D 모델이 없어도 이미지와 내장 오브젝트로 시작할 수 있습니다.',
      alt: '둘로 갈라진 검은 구. 돌리기 위한 고리 세 개가 둘러져 있다',
      turn: '고리를 잡고 돌려 보세요',
      material: '재질',
      caption: '방금 본 페이지가 에디터에 열려 있습니다.',
      captionText:
        '제목을 고쳐 쓰거나 고리를 잡고 오브젝트를 돌려 보세요. 변경 내용은 이 브라우저에만 남습니다.',
      keep: '이어서 만들기',
      editor: 'voxigon 에디터',
      skipEditor: '에디터 건너뛰기',
      openEditor: '에디터 써 보기',
      loading: '에디터를 준비하고 있습니다',
      brief: {
        heading: '말로 만드는\n3D 웹사이트.',
        sub: '업종과 방문자가 해 주었으면 하는 일을 적어 주세요. 구성, 글, 3D까지 AI가 한 번에 만듭니다.',
        ask: '어떤 사이트를 만들까요?',
        placeholder: '예: 나무 가구로 꾸민 작은 카페. 동네 분들이 자리를 예약해 주었으면 합니다.',
        send: '사이트 만들기',
        title: '말로 만드는 3D 웹사이트',
        description:
          '업종과 전하고 싶은 내용을 적으면 AI가 페이지 구성, 글, 3D까지 만듭니다. 만든 사이트는 말로도 손으로도 고칠 수 있습니다. 사이트 1개까지 무료로 공개할 수 있습니다.',
      },
    },
    editor: {
      phone: {
        heading: '스마트폰에서도\n편집할 수 있습니다.',
        text: '한 손가락으로 오브젝트를 움직이고, 두 손가락으로 가까이 당깁니다. 글자와 색도 같은 화면에서 바꿀 수 있습니다. 가입하지 않아도 써 볼 수 있습니다.',
      },
      wide: {
        heading: '페이지 위에서\n바로 편집합니다.',
        text: '글자는 그 자리에서 고쳐 쓰고, 오브젝트는 잡아서 움직입니다. 가입하지 않아도 써 볼 수 있습니다.',
      },
      alt: '에디터 화면. 3D 캔이 선택되어 있고 이동용 화살표가 나와 있다.',
    },
    site: {
      home: '홈',
      signup: '가입',
      heading: '이 페이지에서 해 볼 수 있는 것',
      items: {
        words: {
          heading: '제목 고쳐 쓰기',
          body: '제목을 더블클릭하면 그 자리에서 입력할 수 있습니다.',
        },
        object: {
          heading: '오브젝트 움직이기',
          body: '검은 오브젝트를 잡아서 끌어 보세요. 방향과 크기는 아래 막대에서 바꿉니다.',
        },
        material: {
          heading: '재질과 빛 바꾸기',
          body: '오브젝트를 선택하면 오른쪽에 재질 {materials}종이 나옵니다. 빛은 3D 설정에서 고릅니다.',
        },
      },
      name: '이름',
      email: '이메일',
      send: '가입하기',
      sent: '가입 신청을 받았습니다.',
    },
    templates: {
      heading: '완성된 페이지를 골라\n내용만 바꾸세요.',
      text: '3D 장면과 글의 순서, 문의 페이지까지 갖춰져 있습니다.',
      open: '이 템플릿 열기',
      company: '우리 회사',
      view: '{name} 템플릿의 첫 화면',
      names: {
        launch: '제품 출시',
        story: '구조 설명',
        app: '앱',
        shop: '매장과 상품',
        studio: '스튜디오',
        corporate: '회사 소개',
        showroom: '전시실',
        event: '행사',
      },
      about: {
        launch: '어두운 무대에 제품 하나. 빛만으로 형태를 보여 줍니다.',
        story: '스크롤하면 제품이 위아래로 나뉘고, 안의 부품을 차례로 설명합니다.',
        app: '공중에 뜬 스마트폰에 앱 화면을 띄웁니다.',
        shop: '둥근 받침대에 상품을 올립니다. 상자와 캔의 그림은 가진 이미지로 바꿀 수 있습니다.',
        studio: '커다란 오브젝트 하나를 띄우고, 그 아래에 작업 사례를 싣습니다.',
        corporate: '건물 모형으로 시작해 사업과 회사 개요를 담습니다.',
        showroom: '받침대 위의 작품을 고르면 그 설명으로 이동합니다.',
        event: '밝은 표지에 일정, 장소, 참가 신청을 담습니다.',
      },
    },
    pictures: {
      heading: '가지고 있는 이미지를\n3D 속으로.',
      text: '한 장을 고르면 스마트폰, 노트북, 액자, 캔에 들어갑니다. 이미지는 이 기기를 벗어나지 않습니다.',
      choose: '이미지 선택',
      again: '다른 이미지로 바꾸기',
      failed: '이 이미지를 열 수 없습니다. PNG, JPEG, WebP 파일을 선택해 주세요.',
      no3d: '이 브라우저에서는 3D를 표시할 수 없어 이미지를 넣을 수 없습니다.',
      alt: '같은 이미지를 넣은 3D 스마트폰, 노트북, 액자, 캔',
      steps: {
        laptop: {
          heading: '덮개는 스크롤로 열립니다.',
          text: '단락마다 오브젝트의 위치와 방향, 열린 정도를 정합니다. 그 사이의 움직임은 자동으로 이어집니다.',
        },
        frame: {
          heading: '액자에 넣어 걸어 둡니다.',
          text: '사진은 액자에, 공지는 포스터에. 크기와 기울기는 화면에서 직접 잡아 정합니다.',
        },
        can: {
          heading: '재질에 따라 빛이 달라집니다.',
          text: '크롬은 날카롭게, 천은 부드럽게 빛납니다. 재질은 {materials}종, 이미지를 넣을 수 있는 오브젝트는 {printable}종입니다.',
        },
      },
    },
    publishing: {
      heading: '글자가 먼저,\n3D는 그다음.',
      text: '방문자는 글과 정지 이미지로 바로 읽기 시작합니다. 3D는 뒤에서 불러와 준비되면 이미지와 바뀝니다. 3D를 실행할 수 없는 기기에는 이미지가 그대로 남습니다.',
      still: '{seconds}초 후',
      stillText: '글과 정지 이미지가 모두 보임',
      live: '그다음',
      liveText: '정지 이미지가 3D로 바뀌어 움직임',
      before: '3D보다 먼저 오는 데이터',
      after: '나중에 오는 3D 구성 요소',
      kilobytes: '{n}KB',
      conditions:
        '공개한 템플릿: {template}. 측정 조건: 스마트폰 화면 너비, 다운로드 {down}Mbps·왕복 {rtt}ms 회선, 처리 속도를 {cpu}분의 1로 제한한 Chrome. {date}, {runs}회의 중앙값.',
    },
    operations: {
      heading: '공개한 뒤의 일까지,\n한곳에서.',
      items: {
        approval: {
          title: '승인',
          text: '공개하기 전에 정해진 사람의 확인을 거칠 수 있습니다. 승인한 뒤 내용이 바뀌면 다시 승인을 받습니다.',
        },
        history: {
          title: '기록',
          text: '공개한 버전은 남아 있어 이전 버전으로 되돌릴 수 있습니다. 편집 중인 내용은 공개할 때까지 밖에 보이지 않습니다.',
        },
        languages: {
          title: '세 가지 언어',
          text: '일본어, 영어, 한국어를 한 사이트에 담습니다. 원문을 고치면 고쳐야 할 번역에 표시가 붙습니다.',
        },
        domain: {
          title: '커스텀 도메인',
          text: '가지고 있는 도메인으로 공개합니다. 인증서 발급과 갱신은 자동입니다.',
        },
        forms: {
          title: '문의',
          text: '들어온 문의를 목록으로 읽습니다. 알림 메일이 오지 않아도 기록은 남습니다.',
        },
        search: {
          title: '검색과 공유',
          text: '검색 결과에 나오는 제목과 설명을 페이지마다 정합니다. 공유 이미지에는 3D의 정지 이미지가 들어갑니다.',
        },
        roles: {
          title: '역할',
          text: '편집하는 사람, 승인하는 사람, 공개하는 사람, 보기만 하는 사람. 할 수 있는 일을 나눕니다.',
        },
        export: {
          title: '내보내기',
          text: '사이트와 소재, 문의를 ZIP 파일로 한꺼번에 가져갈 수 있습니다.',
        },
      },
      note: '커스텀 도메인과 세 가지 언어는 Personal 이상, 승인은 Team 이상 요금제에서 쓸 수 있습니다.',
    },
    plans: {
      heading: '사이트 하나는 무료.',
      text: '커스텀 도메인을 쓰거나 사이트가 늘어나면 위 요금제로 바꾸세요.',
      compare: '요금제 비교하기',
      who: {
        free: '써 볼 때, 사이트 하나로 충분할 때.',
        personal: '내 가게나 작품을 나만의 주소로.',
        team: '여럿이 만들고, 승인한 뒤 공개하는 회사에.',
        enterprise: '한도나 계약 조건을 따로 정하고 싶을 때.',
      },
      start: '무료로 시작하기',
      choose: '{plan} 시작하기',
      contact: '상담하기',
      interval: '결제 방식',
      month: '월 결제',
      year: '연 결제',
      yearly: '연 결제는 {perMonth}',
      included: '모든 요금제에 포함',
      includedItems: {
        editor: '에디터의 모든 기능',
        templates: '템플릿 {templates}종',
        objects: '내장 오브젝트 {objects}종과 재질 {materials}종',
        fonts: '일본어, 영어, 한국어 서체',
        forms: '문의 폼',
        history: '버전 기록과 복원',
        https: 'HTTPS로 공개',
        twoFactor: '2단계 인증',
      },
      table: '요금제별 차이',
      rows: {
        sites: '사이트',
        customDomains: '커스텀 도메인',
        members: '멤버',
        storageMb: '소재 용량',
        languages: '사이트당 언어',
        ai: '한 달 AI 사용량',
        badge: '“Made with voxigon” 표시',
        approvals: '공개 전 승인',
        auditLog: '감사 기록',
        extensions: '확장 기능',
      },
      yes: '있음',
      no: '없음',
      from: '{n}부터',
    },
    pricingPage: {
      title: '요금',
      description:
        '사이트 하나는 무료. 커스텀 도메인은 Personal, 승인은 Team부터. 네 가지 요금제의 가격과 한도를 비교할 수 있습니다.',
      heading: '요금',
      text: '사이트 하나는 무료로 공개할 수 있습니다. 커스텀 도메인이나 추가 사이트가 필요할 때 위 요금제로 바꾸면 됩니다.',
      questions: {
        change: {
          q: '요금제는 언제든지 바꿀 수 있나요?',
          a: '바꿀 수 있습니다. 위 요금제는 바로 적용되고, 남은 기간의 차액만 결제합니다. 아래 요금제는 이미 결제한 기간이 끝난 뒤에 적용됩니다.',
        },
        over: {
          q: '한도에 도달하면 어떻게 되나요?',
          a: '해당 항목을 새로 추가할 수 없습니다. 공개 중인 사이트는 그대로 보이고 편집도 계속할 수 있습니다.',
        },
        cancel: {
          q: '해지하면 사이트는 어떻게 되나요?',
          a: '결제한 기간이 끝날 때까지 그대로 쓸 수 있습니다. 그 뒤에는 Free 요금제로 공개를 이어 가거나 이용을 끝낼 수 있습니다. Free 한도를 넘는다면 먼저 줄여 주세요.',
        },
        pay: {
          q: '어떤 결제 방법이 있나요?',
          a: '신용카드로 결제합니다. 영수증은 관리 화면에서 받을 수 있습니다. Enterprise의 결제 방법은 상담해 정합니다.',
        },
        ai: {
          q: 'AI 사용량은 무엇을 뜻하나요?',
          a: 'AI에 초안이나 수정안을 요청할 때마다 든 만큼 줄어듭니다. 한도에 도달하면 다음 달까지 요청할 수 없으며, 추가 요금은 없습니다.',
        },
      },
    },
    enterprise: {
      title: 'Enterprise 상담',
      description:
        '사이트나 멤버 수가 Team 요금제의 한도를 넘거나 계약 조건을 따로 정하고 싶을 때 문의하는 곳입니다.',
      heading: 'Enterprise 상담',
      text: '사이트나 멤버 수가 Team 요금제의 한도를 넘거나 계약 조건을 따로 정하고 싶을 때 문의해 주세요.',
      contents: 'Enterprise에 포함된 내용',
      contentsNote: '수치는 기준값입니다. 한도와 요금은 상담해 계약마다 정합니다.',
      form: {
        company: '회사·단체 이름',
        name: '이름',
        email: '이메일',
        message: '상담 내용',
        messageHint: '사이트와 멤버 수, 시작하고 싶은 시기 등 알고 있는 내용을 적어 주세요.',
        submit: '상담 보내기',
        pending: '보내는 중',
        use: '입력한 내용은 이 상담에 답변하고 계약을 준비하는 데 쓰며, 보낸 날부터 {days}일 뒤에 삭제합니다. 개인정보를 어떻게 다루는지는 {privacy}에서 확인할 수 있습니다.',
        sent: '상담을 접수했습니다',
        sentText: '답변은 {email} 주소로 보냅니다. 오지 않으면 스팸 메일함도 확인해 주세요.',
        failed: '보내지 못했습니다. 다시 보내 주세요.',
      },
    },
    faq: {
      heading: '자주 묻는 질문',
      items: {
        model: {
          q: '3D 모델이 없어도 만들 수 있나요?',
          a: '만들 수 있습니다. 내장 오브젝트가 {objects}종 있고, 그중 {printable}종에는 가지고 있는 이미지를 넣을 수 있습니다. GLB 형식의 모델이 있다면 불러와 쓸 수 있습니다.',
        },
        phone: {
          q: '스마트폰에서는 어떻게 보이나요?',
          a: '카메라의 위치와 거리를 PC와 따로 정합니다. 3D를 실행할 수 없는 기기에는 같은 구도의 정지 이미지가 나옵니다.',
        },
        speed: {
          q: '3D를 넣으면 느려지지 않나요?',
          a: '3D는 글을 읽을 수 있게 된 뒤에 불러옵니다. 화면 밖에 있는 동안은 멈추고, 느린 기기에서는 세밀함을 자동으로 낮춥니다.',
        },
        move: {
          q: '지금 쓰는 사이트를 옮길 수 있나요?',
          a: '자동으로 가져오는 기능은 없습니다. 글과 이미지를 다시 넣은 다음 도메인이 가리키는 곳을 바꿉니다.',
        },
        leave: {
          q: '그만둘 때 데이터를 가져갈 수 있나요?',
          a: '가져갈 수 있습니다. 사이트의 내용과 소재, 들어온 문의를 ZIP 파일로 내보낼 수 있습니다.',
        },
      },
    },
    closing: {
      heading: '이제 직접 만들어 보세요.',
      alt: '둘로 갈라진 흰 구. 스크롤하면 하나로 합쳐진다',
      text: '계정이 없어도 에디터를 써 볼 수 있습니다.',
    },
    demo: {
      bar: '템플릿 “{name}”',
      use: '이 템플릿으로 시작하기',
      back: '템플릿 목록으로 돌아가기',
    },
    legal: {
      terms: {
        heading: '이용약관',
        description: 'voxigon을 이용하는 조건.',
        article: '제{n}조 {title}',
      },
      privacy: {
        heading: '개인정보 처리방침',
        description: 'voxigon이 다루는 개인정보의 내용, 목적, 위탁 사업자, 보관 기간.',
        article: '{n}. {title}',
      },
      disclosure: {
        heading: '사업자 정보',
        description: 'voxigon의 판매 사업자, 요금, 결제, 해지에 대한 안내.',
        article: '{title}',
      },
      since: '{date} 제정',
    },
    footer: {
      pages: '푸터',
      enterprise: 'Enterprise 상담',
      terms: '이용약관',
      privacy: '개인정보 처리방침',
      legal: '사업자 정보',
    },
  },
});

/** 「-ㄹ 수 있습니다」 is one expression. Split at a line end it would leave half of itself on a line of its own. */
const unsplit = <T extends Tree>(tree: T): T =>
  Object.fromEntries(
    Object.entries(tree).map(([key, value]) => [
      key,
      typeof value === 'string'
        ? value.replace(/ 수 (?=[있없])/g, '\u00a0수\u00a0')
        : unsplit(value),
    ]),
  ) as T;

export const TEXTS = { ...WRITTEN, ko: unsplit(WRITTEN.ko) };
export type MarketingTexts = (typeof TEXTS)['ja'];
export const textsOf = (locale: UiLocale): MarketingTexts => TEXTS[locale];

/** Puts values into a text: fill('{n} sites', { n: 3 }) */
export const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all));

/** Every letter that is set in the headline typeface, once. */
export function headlineLetters(locale: UiLocale): string {
  const walk = (tree: object, headline: boolean): string =>
    Object.entries(tree)
      .map(([k, v]) => {
        const here = headline || k === 'heading' || k === 'names';
        return typeof v === 'string' ? (here ? v : '') : walk(v as object, here);
      })
      .join('');
  const letters = new Set(walk(TEXTS[locale], false).replace(/\n/g, ' '));
  return [...letters].sort().join('');
}
