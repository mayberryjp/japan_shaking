<script setup>
const productLink = 'https://hb.afl.rakuten.co.jp/ichiba/5b866ab1.750a2165.5b866ab2.a67240cf/?pc=https%3A%2F%2Fitem.rakuten.co.jp%2Fat-rescue%2F10000171%2F&link_type=picttext&ut=eyJwYWdlIjoiaXRlbSIsInR5cGUiOiJwaWN0dGV4dCIsInNpemUiOiIyNDB4MjQwIiwibmFtIjoxLCJuYW1wIjoicmlnaHQiLCJjb20iOjEsImNvbXAiOiJkb3duIiwicHJpY2UiOjAsImJvciI6MSwiY29sIjoxLCJiYnRuIjoxLCJwcm9kIjowLCJhbXAiOmZhbHNlfQ%3D%3D'
const buyLink = 'https://hb.afl.rakuten.co.jp/ichiba/5b866ab1.750a2165.5b866ab2.a67240cf/?pc=https%3A%2F%2Fitem.rakuten.co.jp%2Fat-rescue%2F10000171%2F%3Fscid%3Daf_pc_bbtn&link_type=picttext&ut=eyJwYWdlIjoiaXRlbSIsInR5cGUiOiJwaWN0dGV4dCIsInNpemUiOiIyNDB4MjQwIiwibmFtIjoxLCJuYW1wIjoicmlnaHQiLCJjb20iOjEsImNvbXAiOiJkb3duIiwicHJpY2UiOjAsImJvciI6MSwiY29sIjoxLCJiYnRuIjoxLCJwcm9kIjowLCJhbXAiOmZhbHNlfQ=='
</script>

<template>
  <aside class="affiliate" aria-label="Affiliate advertisement">
    <p class="affiliate-disclosure">Affiliate advertisement · We may earn a commission.</p>
    <div class="affiliate-card" lang="ja">
      <a :href="productLink" target="_blank" rel="nofollow sponsored noopener">
        <img class="affiliate-product" src="https://hbb.afl.rakuten.co.jp/hgb/5b866ab1.750a2165.5b866ab2.a67240cf/?me_id=1304006&amp;item_id=10000171&amp;pc=https%3A%2F%2Fthumbnail.image.rakuten.co.jp%2F%400_mall%2Fat-rescue%2Fcabinet%2Fcat001%2Fpouch%2Fshelter%2F10000171_beige.jpg%3F_ex%3D240x240&amp;s=240x240&amp;t=picttext" width="240" height="240" loading="lazy" alt="SHELTER プレミアム 2人用防災セット">
      </a>
      <p class="affiliate-title"><a :href="productLink" target="_blank" rel="nofollow sponsored noopener">【選べる非常食】防災セット SHELTER プレミアム 2人用 29種82点 防災グッズ 防災リュック 避難リュック 非常持出袋 シェルター 地震対策 長期保存 家族＜期限管理アプリ付き＞</a></p>
      <div class="affiliate-actions">
        <a :href="productLink" target="_blank" rel="nofollow sponsored noopener"><img src="https://static.affiliate.rakuten.co.jp/makelink/rl.svg" loading="lazy" alt="楽天市場"></a>
        <a class="affiliate-buy" :href="buyLink" target="_blank" rel="nofollow sponsored noopener">楽天で購入</a>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.affiliate{width:260px;max-width:100%;justify-self:center}
.affiliate-disclosure{font-size:11px;line-height:1.5;color:#52614e;margin-bottom:6px}
.affiliate-card{padding:9px;border:1px solid #95a5a6;border-radius:.75rem;background:#fff}
.affiliate-product{display:block;width:240px;max-width:100%;height:auto;aspect-ratio:1}
.affiliate-title{font-size:12px;line-height:1.5;margin:10px 0;overflow-wrap:anywhere}
.affiliate-title a{text-decoration:none}
.affiliate-title a:hover{text-decoration:underline}
.affiliate-actions{display:flex;align-items:center;justify-content:space-between;gap:8px}
.affiliate-actions img{display:block;max-height:27px;max-width:110px;width:auto}
.affiliate-buy{padding:5px 12px;border-radius:16px;background:#bf0000;color:#fff;text-decoration:none;white-space:nowrap;font-size:12px;font-weight:500}
</style>
