import { defineMessages } from './messages/define';

/**
 * The texts of the extensions that the platform runs itself, by their id. Their manifests take the Japanese ones
 * (`OFFICIAL_EXTENSIONS`), and the screen shows them in the language of the person. A setting without its own text
 * here appears as the manifest has it.
 */
export const OFFICIAL_TEXTS = defineMessages({
  ja: {
    'voxigon.ga4': {
      name: 'Google アナリティクス 4',
      description:
        '公開ページにGoogle アナリティクス 4の計測タグを入れます。訪問者が「同意する」を選んだ後だけ読み込み、追跡の拒否（GPC・Do Not Track）がある訪問者には読み込みません。計測の方式が「同意した訪問者だけ」のサイトで使えます。',
      fields: {
        measurementId: {
          label: '測定ID',
          help: 'Google アナリティクスの「データストリーム」に表示される、「G-」で始まるID',
        },
      },
    },
    'voxigon.hubspot-forms': {
      name: 'HubSpotに問い合わせを登録',
      description:
        '公開ページのフォームに届いた内容を、HubSpotのフォームの送信として登録します。認証の鍵は要りません。送れなかったときは時間をおいて送り直し、この画面で状況を確認できます。',
      fields: {
        portalId: {
          label: 'ポータルID（Hub ID）',
          help: 'HubSpotの右上のアカウント名を押すと表示される数字',
        },
        formGuid: {
          label: 'HubSpotのフォームのID',
          help: 'HubSpotのフォームの編集画面のURLにあるID（例：1a2b3c4d-…）',
        },
        fieldMap: {
          label: '項目の対応（任意）',
          help: '1行に1つ、「このサイトの項目名=HubSpotの項目名」と書きます（例：name=firstname）。書かない項目は同じ名前で送ります。',
        },
      },
    },
    'voxigon.slack-notify': {
      name: 'Slackに問い合わせを通知',
      description:
        '公開ページのフォームに届いたことを、Slackのチャンネルに知らせます。設定しなければ受付の知らせだけを送り、送信内容（個人情報）は含めません。',
      fields: {
        webhookUrl: {
          label: 'Incoming WebhookのURL',
          help: 'Slackの「Incoming Webhooks」で作ったURL（https://hooks.slack.com/services/…）',
        },
        includeFields: {
          label: '送信内容も含める（氏名やメールアドレスなどがSlackに送られます）',
        },
      },
    },
  },
  en: {
    'voxigon.ga4': {
      name: 'Google Analytics 4',
      description:
        'Adds the Google Analytics 4 tag to your published pages. It loads only after a visitor chooses “Agree”, and never for visitors who ask not to be tracked (GPC, Do Not Track). Available on sites whose measurement is set to “Only visitors who agreed”.',
      fields: {
        measurementId: {
          label: 'Measurement ID',
          help: 'The ID starting with “G-”, shown under “Data streams” in Google Analytics',
        },
      },
    },
    'voxigon.hubspot-forms': {
      name: 'Send inquiries to HubSpot',
      description:
        'Registers what arrives through the forms of your published pages as submissions of a HubSpot form. No API key is needed. If sending fails, it is tried again later, and this page shows how it went.',
      fields: {
        portalId: {
          label: 'Hub ID',
          help: 'The number you see when you click the account name at the top right in HubSpot',
        },
        formGuid: {
          label: 'ID of the HubSpot form',
          help: 'The ID in the address of the form editor in HubSpot (such as 1a2b3c4d-…)',
        },
        fieldMap: {
          label: 'Field mapping (optional)',
          help: 'One pair per line: field name on this site=field name in HubSpot (such as name=firstname). Other fields are sent under the same name.',
        },
      },
    },
    'voxigon.slack-notify': {
      name: 'Notify Slack of inquiries',
      description:
        'Tells a Slack channel when something arrives through the forms of your published pages. Unless you choose otherwise, the message leaves out what the visitor wrote (personal information).',
      fields: {
        webhookUrl: {
          label: 'URL of the incoming webhook',
          help: 'The URL you created under “Incoming Webhooks” in Slack (https://hooks.slack.com/services/…)',
        },
        includeFields: {
          label:
            'Include what the visitor wrote (names, email addresses and so on are sent to Slack)',
        },
      },
    },
  },
  ko: {
    'voxigon.ga4': {
      name: 'Google 애널리틱스 4',
      description:
        '공개 페이지에 Google 애널리틱스 4 측정 태그를 넣습니다. 방문자가 “동의”를 선택한 뒤에만 불러오며, 추적 거부(GPC, Do Not Track)를 설정한 방문자에게는 불러오지 않습니다. 측정 방식이 “동의한 방문자만”인 사이트에서 사용할 수 있습니다.',
      fields: {
        measurementId: {
          label: '측정 ID',
          help: 'Google 애널리틱스의 “데이터 스트림”에 표시되는 “G-”로 시작하는 ID',
        },
      },
    },
    'voxigon.hubspot-forms': {
      name: 'HubSpot에 문의 등록',
      description:
        '공개 페이지의 폼으로 들어온 내용을 HubSpot 폼 제출로 등록합니다. 인증 키는 필요 없습니다. 보내지 못하면 시간을 두고 다시 보내며, 이 화면에서 상황을 확인할 수 있습니다.',
      fields: {
        portalId: {
          label: '포털 ID(Hub ID)',
          help: 'HubSpot 오른쪽 위의 계정 이름을 누르면 표시되는 숫자',
        },
        formGuid: {
          label: 'HubSpot 폼 ID',
          help: 'HubSpot 폼 편집 화면의 URL에 있는 ID(예: 1a2b3c4d-…)',
        },
        fieldMap: {
          label: '항목 연결(선택)',
          help: '한 줄에 하나씩 “이 사이트의 항목 이름=HubSpot의 항목 이름”으로 적습니다(예: name=firstname). 적지 않은 항목은 같은 이름으로 보냅니다.',
        },
      },
    },
    'voxigon.slack-notify': {
      name: 'Slack에 문의 알림',
      description:
        '공개 페이지의 폼으로 문의가 들어오면 Slack 채널에 알립니다. 따로 설정하지 않으면 접수 사실만 보내고, 제출 내용(개인정보)은 포함하지 않습니다.',
      fields: {
        webhookUrl: {
          label: 'Incoming Webhook URL',
          help: 'Slack의 “Incoming Webhooks”에서 만든 URL(https://hooks.slack.com/services/…)',
        },
        includeFields: {
          label: '제출 내용도 포함(이름, 이메일 주소 등이 Slack으로 전송됩니다)',
        },
      },
    },
  },
});

export type OfficialId = keyof (typeof OFFICIAL_TEXTS)['ja'];
