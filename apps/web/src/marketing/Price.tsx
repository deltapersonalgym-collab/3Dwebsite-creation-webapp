import type { PublicPlan } from '@/server/billing/public-plans';

/** What a plan costs: the amount in large type, and what belongs to it (per month, tax) in small. */
export function Price({
  price,
  interval = 'month',
}: {
  price: PublicPlan['price'];
  interval?: 'month' | 'year';
}) {
  if (price.kind === 'listed') {
    const listed = price[interval];
    if (listed.state === 'available') return <Amount text={listed.text} />;
    return listed.state === 'unavailable' ? (
      <span className="mk-price__words">{listed.text}</span>
    ) : null;
  }
  return price.kind === 'free' ? (
    <Amount text={price.text} />
  ) : (
    <span className="mk-price__words">{price.text}</span>
  );
}

/** The texts begin with the amount in every language: "¥1,980／月（税込）", "¥1,980 / month". */
function Amount({ text }: { text: string }) {
  const [, amount = text, rest = ''] = /^(\D*[\d.,]+)(.*)$/.exec(text) ?? [];
  return (
    <>
      <span className="mk-price__amount">{amount}</span>
      <span className="mk-price__rest">{rest}</span>
    </>
  );
}
