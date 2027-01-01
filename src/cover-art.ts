import { rgb } from "./task-color.ts";

// Interpolate in sRGB, including the original cover artwork's channel rounding.
export function mix(a: string, b: string, t: number): string {
  const u = rgb(a), v = rgb(b);
  return "#" + u.map((x, i) => Math.round(x * (1 - t) + v[i] * t).toString(16).padStart(2, "0")).join("");
}

export function paletteFor(h: string) {
  // Only resolved six-digit colours may enter a template, never arbitrary CSS.
  if (typeof h !== "string" || !/^#[0-9a-f]{6}$/i.test(h)) h = "#5b5bd6";
  const [r, g, b] = rgb(h);
  const lightness = (.25 * r + .64 * g + .11 * b) / 255;
  const base = mix(h, "#17162f", Math.max(.15, 1 - .308 / Math.max(.1, lightness)));
  const tone = lightness < .34 ? mix(h, "#f0f4ff", .34 - lightness) : h;
  return {
    hue: h, base, tone, ink: mix(tone, "#100f30", .72), dark: mix(tone, "#171038", .55),
    shade: mix(tone, "#201637", .33), sky: mix(tone, "#fff3df", .35), mid: mix(tone, "#faf1ff", .46),
    pale: mix(tone, "#fff8e7", .72), ice: mix(tone, "#fff9fb", .85), snow: "#fffdf6", cream: "#ffefc2",
    gold: "#ffbe54", honey: "#ffdf85", coral: "#ff7953", rust: "#d8553c", leaf: "#48bc92", mint: "#a0e6b8",
  };
}

// Coordinates are in a 360 × 172 viewBox. $ marks palette slots and @ marks
// gradient fills. These helpers only receive constants from the scenes below.
const path = (d: string, paint: string, op = 1) =>
  `<path d="${d}" fill="${paint}" opacity="${op}"/>`;
const line = (d: string, color: string, width = 1, op = 1) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" opacity="${op}" stroke-linecap="round" stroke-linejoin="round"/>`;
const ellipse = (x: number, y: number, rx: number, ry: number, color: string, op = 1) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${color}" opacity="${op}"/>`;
const dot = (x: number, y: number, r: number, color: string, op = 1) => ellipse(x, y, r, r, color, op);
const box = (x: number, y: number, w: number, h: number, r: number, color: string, op = 1) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}" opacity="${op}"/>`;
const group = (transform: string, inside: string, op = 1) => `<g transform="${transform}" opacity="${op}">${inside}</g>`;
const turn = (degrees: number, x: number, y: number, inside: string) => group(`rotate(${degrees} ${x} ${y})`, inside);
const place = (x: number, y: number, s: number, inside: string) => group(`translate(${x} ${y}) scale(${s})`, inside);
const shine = (x: number, y: number, s = 1, col = "$snow") =>
  place(x, y, s, path("M0-10Q1-1 8 0 1 1 0 10-1 1-8 0-1-1 0-10", col));
const star = (x: number, y: number, s = 1, col = "$honey") =>
  place(x, y, s, path("M0-11 3.4-3.8 11-3 5.4 2.3 6.8 10 0 6.4-6.8 10-5.4 2.3-11-3-3.4-3.8Z", col));
const cloud = (x: number, y: number, s = 1, op = .65) =>
  place(x, y, s, path("M0 0Q3-6 16-6C16-14 24-18 32-14C40-33 66-29 68-10Q82-12 85-5L98 0Z", "$snow", op));
const shade = (x = 266, y = 145, w = 70) => ellipse(x, y, w, 9, "$ink", .16) + ellipse(x, y - 1, w * .74, 5, "$ink", .1);
const pine = (x: number, y: number, s: number, paint: string) =>
  place(x, y, s, path("M0 0-6 17h3l-6 12h5l-8 14H12L4 29h5L3 17h3Z", paint));
const glints = (points: [number, number, number][]) =>
  points.map(([x, y, s]) => s > 0 ? shine(x, y, s, "$cream") : dot(x, y, -s, "$snow", .8)).join("");

type Ridge = 0 | 1 | 2 | null;

function climate(phase: Ridge) {
  const sky = box(0, 0, 360, 172, 0, "@back") + dot(289, 89, 113, "@halo") +
    `<circle cx="289" cy="89" r="93" fill="none" stroke="$snow" stroke-opacity=".2"/>`;
  if (phase === null) return sky; // These subjects already have a landscape.
  const [far, near, edge] = [
    ["M0 160C95 158 118 86 222 105Q311 121 360 73V172H0Z", "M70 172Q136 115 226 134T360 102V172Z", "M92 172Q175 119 256 146T390 98"],
    ["M54 172C172 73 200 144 289 98Q336 69 360 78V172Z", "M75 175Q167 117 239 139T360 103V174Z", "M99 169Q171 129 256 151T369 110"],
    ["M17 169Q110 102 202 132T360 72V172H17Z", "M87 172C159 101 247 161 360 113V172Z", "M96 175C164 111 253 172 360 122"],
  ][phase];
  return sky + path(far, "@halo") + path(near, "$dark", .32) + line(edge, "$snow", .9, .24) +
    group("translate(9 6)", line(edge, "$snow", .8, .13));
}

// Store the ridge variant with the scene so its background is independent of list order.
const scenes = {
  reading: [0, () => {
    function volume(cloth: string, side: string) {
      return path("M0 30 62 0l76 24v19L78 74 1 51Q-6 48-5 40-5 33 0 30Z", side) +
        path("m77 53 61-29v3l-2 2v10l2 1-61 31q-6-9 0-18", "@page") +
        line("M135 29 79 57m55-24L91 55m44-17L78 67", "#e4bd90", .85) +
        path("M0 30 62 0l76 24-61 30Z", cloth) +
        line("M137 24 77 54 0 30", "$snow", 1, .55) +
        path("M0 31q-10 9 0 19l77 23q-10-9 0-19Z", "$ink", .16) +
        line("M2 33Q-4 38 0 44m10-9q-6 7-1 17m4-16q-6 7-1 17m54-1q-6 6-1 17m4-16q-6 6-1 17", "$cream", 1.2, .8) +
        line("m24 46 24 7", "$cream", 2, .7);
    }
    return shade(265, 147, 73) +
      group("translate(199 37) rotate(-7 69 55)", group("translate(-5 38) rotate(-5 65 45)", volume("$mid", "$dark")) +
        group("translate(1 19) rotate(5 65 45)", volume("$honey", "$coral")) +
        volume("@porcelain", "$tone") +
        line("m12 30 51-25 63 19-50 25Z", "$snow", 1.5) +
        path("m70 16 3 8 14 2-16 2-6 8-1-7-15-3 15-2Z", "$tone") +
        path("m92 52 12-6 2 30-6-3-6 9Z", "$coral") +
        path("m92 52 12-6 1 6-12 6Z", "$rust", .55)) +
      glints([[202, 42, 1.15], [294, 24, .65], [332, 129, .9], [170, 84, .6], [228, 23, -2], [182, 123, -1.7], [143, 32, -1.4], [343, 96, -1.7]]);
  }],

  summit: [null, () =>
    dot(275, 87, 52, "@sun") +
    cloud(151, 72, .91, .44) +
    cloud(307, 64, .8, .56) +
    path("M61 166 179 85l39 16 21-16 39 25 59-42 23 9v95H61", "$pale", .58) +
    path("m99 156 85-47 31 4 57-56 24 26 12 4 28 25 24-16v76H99Z", "$tone") +
    path("m110 172 107-59 55-56-21 51-22 6-20 34Z", "$mid") +
    path("m236 93 36-36 24 26-13-6 1 7-12-10-15 16 1-9Z", "$snow") +
    line("M272 57V26", "$dark", 2) +
    path("M273 26q8-4 15 0t15 0l-5 8 5 6q-9 3-15-1t-15 0Z", "$gold") +
    path("M273 26q8-4 15 0t15 0l-5 8q-7 0-12-3t-13 1Z", "$honey") +
    path("M0 172Q65 150 160 130T264 92Q306 125 360 88V172Z", "$shade") +
    path("M134 172Q188 129 252 124T360 103V172Z", "$dark") +
    path("M264 92q-6 7 6 11 19 8-11 15-38 9-4 16 34 6 30 16-3 9-24 22h-38q61-22 23-33-41-11 9-23 34-7 10-14-8-3-1-10Z", "$pale") +
    pine(322, 89, .75, "$dark") +
    pine(307, 99, .47, "$dark") +
    pine(198, 111, .61, "$dark") +
    pine(211, 106, .46, "$dark") +
    path("M278 172Q315 143 360 140V172Z", "$ink", .83) +
    pine(346, 87, 1.5, "$ink") +
    pine(324, 114, .9, "$ink") +
    pine(184, 121, 1.2, "$ink") +
    pine(202, 135, .86, "$ink") +
    line("M183 35q6-1 10 4 1-7 9-10m5 16q4-1 7 2 1-4 6-6", "$dark", 1.8) +
    glints([[332, 32, .58], [232, 50, .63], [245, 27, -1.4]])],

  flight: [null, () =>
    dot(295, 105, 78, "@sun", .88) +
    cloud(144, 56, .78, .54) +
    cloud(308, 82, .8, .61) +
    path("M136 172q10-22 44-23 9-22 31-17 14-21 41-8 19-13 39 1 9-22 30-19 17-18 39-12v78Z", "$pale") +
    path("M154 172q25-22 55-14 15-13 34-7 14-23 44-16 18-20 36-11 9-12 37-10v58Z", "$cream") +
    path("M248 172q16-17 38-16 16-14 43-11 14-13 31-13v40Z", "$sky") +
    `<path d="M140 30c35 9 20 59 64 74 39 14 35-30 9-13-24 15 16 48 48 5" fill="none" stroke="$snow" stroke-width="2" stroke-dasharray="4 6" stroke-linecap="round"/>` +
    group("translate(4 6)", path("m204 63 112-29-27 87-34-34-10 20-6-30Z", "$dark", .19)) +
    path("m204 63 112-29-27 87-34-34-10 20-6-30Z", "$snow") +
    path("m239 77 77-43-61 53-10 20Z", "$sky") +
    path("m245 107 10-20 15 15Z", "$shade") +
    path("m255 87 61-53-27 87Z", "@page") +
    line("m255 87 61-53-27 87", "$snow", 2) +
    glints([[222, 33, .82], [328, 100, .65], [181, 121, .72], [196, 76, -1.8], [334, 51, -1.4]])],

  study: [0, () =>
    shade(264, 146, 67) +
    turn(-8, 264, 81, path("M225 56H304V95Q266 119 225 95Z", "@body") +
      path("M225 56H246V101L225 95Z", "$ink", .4) +
      path("M225 62 265 85 304 64V75L265 95 225 74Z", "$ink", .52) +
      path("M194 52 266 25 339 53 266 87Z", "$ink") +
      path("M194 48 266 21 339 49 266 82Z", "@darkblue") +
      line("M194 48 266 82 339 49", "$mid", 1.8) +
      line("M204 48 266 25 328 49 266 77Z", "$mid", 1, .61) +
      line("M267 48 316 62V96", "$gold", 2.5) +
      ellipse(266, 48, 7, 3.5, "$gold") +
      ellipse(266, 47, 6, 2, "$cream") +
      dot(316, 94, 4.5, "$honey") +
      path("M313 98H319L324 116Q317 120 309 116Z", "@gold") +
      line("M315 101 313 115", "$cream", 1.4)) +
    turn(12, 254, 123, box(201, 110, 105, 24, 10, "@page") +
      ellipse(210, 122, 9, 12, "$honey") +
      ellipse(210, 122, 6, 9, "$snow") +
      ellipse(210, 122, 4, 6, "$gold") +
      path("M302 115Q310 119 305 131L286 134Q292 121 286 110H299Z", "$snow", .8) +
      path("M246 110Q255 119 246 134H261Q269 121 260 110Z", "$coral") +
      path("M250 123 243 145 252 141 257 147 260 123Z", "$rust") +
      dot(255, 124, 11, "$gold") +
      dot(255, 124, 8, "$rust") +
      star(255, 124, .56, "$cream")) +
    glints([[203, 86, .94], [305, 28, .73], [185, 48, .53], [346, 95, -2], [233, 24, -1.7], [319, 141, .55]])],

  work: [1, () =>
    shade() +
    turn(-6, 262, 89, path("M201 60V50Q201 42 210 42H244L256 55H315Q324 55 324 64V130Q324 139 314 139H210Q201 139 201 130Z", "$dark") +
      path("M201 63V50Q201 42 210 42H244L256 55H315Q324 55 324 64Z", "$gold") +
      turn(13, 267, 80, box(235, 31, 77, 84, 6, "$pale")) +
      turn(4, 258, 77, box(219, 30, 79, 87, 6, "@page") +
        path("M283 30 298 45H285Q283 45 283 42Z", "$honey") +
        line("M231 43H259M231 51H249", "$shade", 3) +
        box(231, 66, 9, 12, 2, "$mid") +
        box(245, 61, 9, 17, 2, "$tone") +
        box(259, 54, 9, 24, 2, "$coral") +
        box(273, 47, 9, 31, 2, "$gold")) +
      path("M201 131 195 76Q194 69 201 69H234Q242 69 248 76L255 83H324Q332 83 330 92L323 131Q321 141 313 141H210Q202 141 201 131Z", "@porcelain") +
      line("M196 75Q196 69 202 69H235Q242 69 248 76L255 83H322Q330 83 330 91", "$snow", 2) +
      box(212, 90, 38, 6, 3, "$shade", .7) +
      box(212, 101, 23, 4, 2, "$shade", .4) +
      dot(296, 121, 25, "$ink", .14) +
      dot(296, 117, 24, "$snow") +
      dot(296, 117, 20, "@body") +
      line("m286 117 7 7 13-15", "$snow", 4.3)) +
    glints([[183, 87, .8], [210, 28, .62], [328, 39, 1], [271, 19, -1.7], [187, 124, -2], [339, 114, -1.6]])],

  savings: [2, () => {
    const coin = (x: number, y: number, w: number) => place(x, y, w, box(-29, 0, 58, 10, 1, "@gold") +
        ellipse(0, 10, 29, 8, "#e08535") +
        ellipse(0, 8, 29, 8, "@gold") +
        ellipse(0, 0, 29, 8, "$cream") +
        ellipse(0, 0, 24, 6, "$gold") +
        line("M-19 7v5m4-5v6m4-5v6m29-7v5m4-6v5", "#c16d27", 1, .64));
    return shade(265, 147, 77) +
      line("M231 94Q231 69 248 47", "#146b5b", 3.4) +
      path("M236 72Q234 37 197 41Q203 72 236 72Z", "$leaf") +
      path("M236 72Q227 47 197 41Q209 69 236 72Z", "#198267") +
      path("M238 65Q227 26 266 21Q271 61 238 65Z", "$mint") +
      path("M238 65Q253 56 266 21Q269 59 238 65Z", "#239977") +
      line("M211 50 234 71 251 37", "#ceffca", 1.6, .85) +
      [129, 117, 105, 93, 81].map((y, i) => coin(227 + i % 2 * 2, y, .99)).join("") +
      turn(14, 286, 92, ellipse(289, 92, 42, 45, "#be5b26") +
        ellipse(284, 92, 41, 45, "@gold") +
        ellipse(281, 91, 37, 41, "$cream") +
        ellipse(281, 91, 34, 38, "@gold") +
        ellipse(281, 91, 29, 33, "#f5a63c") +
        star(282, 93, 2.19, "#cb762a") +
        star(280, 90, 2.19, "$cream") +
        line("M251 82Q254 65 270 57", "$snow", 2.4, .83)) +
      coin(302, 135, .95) +
      coin(303, 125, .95) +
      coin(301, 115, .95) +
      glints([[203, 31, .7], [183, 90, .96], [295, 26, 1.21], [333, 64, .64], [338, 98, -1.6], [275, 38, -1.5]]);
  }],

  health: [0, () => {
    const heart = "M266 141Q226 116 208 89C177 41 238 10 266 51C294 10 354 42 324 89Q305 117 266 141Z";
    const cross = (x: number, y: number, s: number) => place(x, y, s, box(-4, -12, 8, 24, 2.4, "$cream") +
        box(-12, -4, 24, 8, 2.4, "$cream"));
    return shade(264, 147, 55) +
      turn(-9, 266, 88, group("translate(2 6)", path(heart, "$dark", .5)) +
        path(heart, "@heart") +
        path("M211 91Q247 118 327 64Q332 99 266 141Q225 114 211 91Z", "#b91846", .22) +
        line("M214 67Q216 45 238 45", "$snow", 5, .76) +
        line("M282 45Q299 35 315 50", "$snow", 3.2, .4)) +
      line("M188 88H232L243 72 257 109 274 59 286 94 296 80 303 88H337", "$dark", 7, .23) +
      line("M188 85H232L243 69 257 106 274 56 286 91 296 77 303 85H337", "$snow", 4.9) +
      dot(188, 85, 4.2, "$honey") +
      dot(337, 85, 4.2, "$snow") +
      turn(-12, 199, 38, cross(199, 38, .87)) +
      turn(13, 324, 120, cross(324, 120, .74)) +
      glints([[225, 122, .86], [329, 31, .85], [267, 25, .51], [176, 58, -1.7], [311, 141, -1.5]]);
  }],

  home: [null, () => {
    const windowAt = (x: number, y: number) => place(x, y, 1, box(0, 0, 18, 21, 2, "$snow") +
        box(2, 2, 14, 17, 1, "$honey") +
        line("M9 2V19M2 11H16", "$snow", 2));
    const tree = (x: number, y: number, s: number) => place(x, y, s, ellipse(0, 0, 13, 30, "$shade") +
        path("M0-30Q24 0 0 30Z", "$dark", .53) +
        line("M0-8V42M0 12 7 0M0 4-6-4", "$ink", 2.2, .8));
    return dot(304, 61, 33, "@sun") +
      cloud(139, 67, .9, .6) +
      cloud(281, 51, .8, .67) +
      path("M60 172Q158 80 239 110T360 76V172Z", "$mid") +
      path("M21 172Q167 92 275 137L360 92V172Z", "$shade") +
      tree(200, 102, .95) +
      tree(333, 95, 1.25) +
      tree(352, 114, .81) +
      path("M217 80 253 46 313 84V136H217Z", "$cream") +
      path("M264 78H313V136H264Z", "$gold") +
      box(286, 37, 13, 32, 2, "$rust") +
      box(284, 35, 17, 6, 1.5, "$cream") +
      path("M206 85 245 39H292L327 85H272Z", "@roof") +
      path("M215 84 245 49 276 84V136H215Z", "@page") +
      path("M207 84 245 38 283 84H274L245 50 216 84Z", "$rust") +
      line("M205 85 245 37 285 85", "$snow", 4.2) +
      dot(245, 73, 9, "$snow") +
      dot(245, 73, 6.8, "$shade") +
      path("M232 136V108A12 12 0 0 1 256 108V136Z", "$dark") +
      dot(250, 119, 1.7, "$gold") + windowAt(286, 96) +
      path("M95 172Q167 134 236 132T360 131V172Z", "$dark") +
      path("M236 132Q249 143 226 151T200 172H243Q240 165 258 155T253 132Z", "$pale") +
      dot(215, 131, 15, "$tone") +
      dot(199, 137, 12, "$sky") +
      dot(293, 134, 13, "$tone") +
      dot(309, 129, 17, "$shade") +
      dot(325, 136, 11, "$tone") +
      line("M172 38q6-1 10 4 1-7 9-10m5 16q4-1 7 2 1-4 6-6", "$dark", 1.8) +
      glints([[220, 24, .7], [335, 40, .8], [175, 90, -2]]);
  }],

  art: [2, () => {
    const board = "M251 137C193 136 175 80 216 48C254 15 315 29 323 75C328 107 296 95 282 103C263 115 285 139 251 137ZM252 115A10 8 0 1 0 232 115A10 8 0 1 0 252 115Z";
    const paint = (x: number, y: number, col: string) => turn(-20, x, y, ellipse(x, y + 2, 12, 9, "$rust", .3) +
        ellipse(x, y, 11.5, 9, col) +
        ellipse(x - 3, y - 3, 4, 1.8, "$snow", .65));
    return shade(266, 145, 66) +
      turn(-7, 262, 80, group("translate(0 6)", path(board, "#c57640")) +
        path(board, "@page") +
        line("M206 67Q239 21 295 47", "$snow", 2, .9) +
        paint(215, 91, "#ff7657") +
        paint(231, 64, "#ffb438") +
        paint(259, 53, "#43b991") +
        paint(288, 61, "#4c91e3") +
        paint(305, 82, "#9769dd")) +
      turn(35, 290, 86, path("M286 73Q285 64 287 61Q290 57 294 61L300 139Q298 157 292 146Z", "$dark") +
        path("M291 78 297 142 291 135Z", "$tone") +
        path("M281 57H298L297 83 284 85Z", "@porcelain") +
        line("M284 78H297M282 64H298", "$shade", 1.7) +
        path("M282 58Q268 46 286 29Q291 24 288 13Q315 42 297 58Z", "$ink") +
        path("M275 46Q277 38 286 29Q291 24 288 13Q301 28 302 41Q295 37 293 44T286 45Q281 40 275 46Z", "$honey") +
        line("M280 39 288 29", "$snow", 1.8)) +
      dot(192, 63, 4, "$honey") +
      dot(325, 118, 5, "$mint") +
      glints([[184, 105, .87], [213, 31, .8], [287, 21, .6], [340, 80, 1], [307, 134, -2]]);
  }],

  code: [0, () =>
    shade(263, 143, 82) +
    box(199, 37, 132, 89, 8, "$ink") +
    box(199, 34, 132, 89, 8, "@porcelain") +
    box(204, 39, 122, 79, 5, "@darkblue") +
    box(211, 46, 108, 12, 3, "$mid", .24) +
    dot(218, 52, 2.2, "$coral") +
    dot(225, 52, 2.2, "$honey") +
    dot(232, 52, 2.2, "$mint") +
    line("M215 68H230M215 76H226M222 84H242M215 100H233M287 68H308M294 76H310M291 100H306", "$mid", 3, .58) +
    line("M215 92H228M301 84H310", "$gold", 3, .94) +
    path("M199 121H331L346 137Q346 144 337 144H194Q184 144 184 137Z", "$shade") +
    path("M199 120H331L346 137H184Z", "@porcelain") +
    path("M209 123H322L329 130H202Z", "$tone", .67) +
    path("M248 132H282L286 136H244Z", "$mid") +
    line("M186 137H344", "$snow", 1.6) +
    turn(-7, 266, 85, box(232, 64, 68, 47, 8, "$ink", .56) +
      box(232, 60, 68, 47, 8, "@page") +
      line("M252 74 242 83 252 92M280 74 290 83 280 92", "$dark", 4.6) +
      line("M270 71 262 95", "$coral", 4.5)) +
    glints([[182, 69, .98], [212, 21, .58], [336, 27, 1.26], [343, 103, .65], [185, 110, -2], [283, 23, -1.8]])],

  photo: [1, () => {
    const lens = dot(271, 98, 39, "$ink", .38) +
      dot(271, 94, 39, "$ink") +
      dot(271, 93, 36, "@porcelain") +
      dot(271, 93, 31, "$ink") +
      dot(271, 93, 26, "$shade") +
      dot(271, 93, 24, "$ink") +
      dot(271, 93, 17, "@glass") +
      dot(271, 93, 11, "#202038") +
      dot(262, 84, 6, "$snow", .82) +
      dot(278, 99, 3.5, "$mint", .8) +
      line("M248 99Q252 115 269 117", "$mid", 1.8, .85) +
      line("M271 68Q290 68 295 87", "$sky", 2, .89);
    return shade(267, 145, 74) +
      turn(-8, 266, 89, box(208, 43, 24, 10, 3, "$ink") +
        box(208, 40, 24, 7, 2, "$pale") +
        path("M236 56 249 31H290L302 56Z", "$dark") +
        path("M243 54 252 31H287L297 54Z", "$cream") +
        box(257, 36, 25, 12, 3, "$ink") +
        box(262, 39, 15, 6, 1, "$mid") +
        box(195, 51, 143, 83, 13, "$ink") +
        box(195, 49, 143, 81, 12, "@page") +
        box(195, 72, 143, 47, 3, "@darkblue") +
        box(201, 70, 24, 53, 5, "$ink") +
        line("M207 78V114M213 78V114M219 78V114", "$sky", 1.6, .24) +
        box(306, 56, 21, 10, 2, "$shade") +
        box(309, 58, 14, 6, 1.3, "$snow") +
        dot(216, 61, 5, "$coral") +
        dot(319, 85, 4, "$gold") + lens) +
      glints([[185, 77, .68], [209, 35, 1.13], [306, 23, .7], [339, 128, 1.16], [230, 22, -1.8], [185, 117, -1.6]]);
  }],

  sound: [2, () => {
    const note = (x: number, y: number, s: number) => group(`translate(${x} ${y}) scale(${s}) skewY(-12)`, ellipse(0, 0, 6, 4.3, "$honey") +
        path("M3 0V-21L14-18V-12L6-15V0Z", "$honey"));
    const ear = box(-15, -25, 30, 50, 12, "$shade") +
      box(-16, -25, 25, 47, 11, "@porcelain") +
      box(3, -29, 16, 57, 7, "@darkblue") +
      box(8, -26, 9, 51, 4, "$ink") +
      line("M-10-15V8", "$snow", 2.3, .8);
    return shade(267, 148, 58) +
      turn(-12, 266, 86, line("M211 103V84C211 7 321 7 321 84V103", "$dark", 17) +
        line("M211 95V80C211 6 321 6 321 80V95", "@porcelain", 14) +
        line("M211 78C211 7 321 7 321 78", "$snow", 3.3, .85) +
        line("M216 56C236 10 296 10 316 56", "$honey", 8) +
        box(203, 76, 16, 21, 5, "$gold") +
        box(313, 76, 16, 21, 5, "$gold") +
        turn(-10, 216, 111, place(216, 111, 1, ear)) +
        group("translate(316 111) scale(-1 1) rotate(-10)", ear) +
        group("translate(256 108) skewY(-12)", ellipse(-3, 0, 9, 6, "$cream") +
          ellipse(21, 0, 9, 6, "$cream") +
          path("M2 0V-35H30V0H25V-26H7V0Z", "$cream"))) +
      note(331, 43, .93) +
      note(185, 81, .82) +
      glints([[205, 45, .96], [241, 26, .61], [338, 84, .63], [186, 119, -2], [302, 143, -2]]);
  }],

  garden: [0, () => {
    const leaf = (x: number, y: number, angle: number, s: number, a: string, b: string) => group(`translate(${x} ${y}) rotate(${angle}) scale(${s})`, path("M0 0Q-39-25 0-65Q37-28 0 0Z", a) +
        path("M0 0Q37-28 0-65Z", b) +
        line("M0 2V-49M0-19-10-31M0-31 8-40", "$cream", 1.4, .62));
    const flower = (x: number, y: number, s: number) => place(x, y, s, [0, 60, 120, 180, 240, 300].map(a => turn(a, 0, 0, ellipse(0, -11, 7, 11, "$cream"))).join("") +
        dot(0, 0, 8, "$gold") +
        dot(-1, -1, 5, "$honey"));
    return shade(265, 148, 55) +
      line("M270 109Q251 86 229 68M267 99Q260 52 271 33M274 107Q274 76 300 62", "$dark", 3.2) +
      leaf(257, 86, -54, 1.13, "$pale", "$leaf") +
      leaf(264, 72, -14, .89, "$mint", "#2d9574") +
      leaf(273, 85, 49, .99, "$mint", "#228a63") +
      leaf(265, 99, -78, .82, "#51b982", "#1a765c") +
      leaf(270, 103, 69, .91, "$pale", "#49ac74") +
      line("M264 100Q267 64 285 45M252 105Q232 82 222 72", "#237254", 2.5) +
      flower(286, 42, 1.07) +
      flower(221, 78, .69) +
      path("M225 99H306L297 139Q295 146 265 146Q235 146 234 139Z", "@roof") +
      path("M225 98H306L303 115Q263 121 228 114Z", "$rust") +
      box(221, 93, 89, 17, 5, "@page") +
      ellipse(265, 94, 43, 4, "$cream") +
      line("M242 121 245 134", "$honey", 4, .83) +
      shine(267, 129, 1.14, "$cream") +
      turn(-24, 207, 39, path("M207 40Q187 17 188 35Q190 43 204 43Q193 52 204 52L208 42Q221 52 218 42L211 39Q227 25 216 22Q207 22 207 40Z", "$gold") +
        line("M205 45 208 35", "$dark", 2)) +
      glints([[191, 99, .81], [235, 24, .54], [335, 41, 1.06], [324, 124, .9], [309, 22, -1.6], [183, 70, -2]]);
  }],

  launch: [null, () => {
    const rocket = path("M-16 2Q-41 12-40 45L-14 31H14L40 45Q41 13 16 2Z", "@roof") +
      path("M-14 26H14V42H-14Z", "$ink") +
      path("M-17 26H17V36H-17Z", "$gold") +
      path("M-16 28Q-34-28 0-70Q34-28 16 28Z", "@porcelain") +
      path("M0-70Q34-28 16 28H1Q19-27 0-70Z", "$mid", .68) +
      path("M-15-40Q-9-60 0-70Q10-58 15-40Z", "@roof") +
      line("M-15-39H15", "$snow", 2.1) +
      dot(0, -14, 14, "$snow") +
      dot(0, -14, 11, "$dark") +
      dot(0, -14, 8, "@glass") +
      dot(-3, -17, 3.3, "$snow", .8) +
      path("M0 5Q-10 24 0 48Q10 24 0 5Z", "$coral") +
      path("M-11 42Q-17 62 0 89Q17 62 11 42Z", "$gold") +
      path("M-6 42Q-5 61 0 69Q6 57 6 42Z", "$snow");
    return dot(271, 93, 74, "@halo") +
      line("M137 98 174 61M155 121 209 67M300 135 345 90M315 101 337 79", "$snow", 1.35, .45) +
      path("M127 172Q146 134 176 147Q193 127 211 131Q228 111 249 134Q274 120 294 147Q319 119 360 130V172Z", "$mid") +
      path("M143 172Q158 146 192 149Q215 117 243 141Q266 147 269 158Q311 138 338 159L360 145V172Z", "$ice") +
      path("M231 172Q264 150 300 159Q325 136 360 157V172Z", "$sky") +
      group("translate(275 71) rotate(40)", rocket) +
      glints([[194, 46, 1.17], [236, 22, .69], [339, 61, .97], [327, 116, .57], [213, 26, -2], [182, 88, -1.8], [313, 90, -1.8]]);
  }],

  target: [2, () => {
    const rings = ["$ink", "$snow", "$coral", "$snow", "$coral", "$snow", "$rust"].map((c, i) => ellipse(253, 89, 51 - 7.3 * i, 55 - 7.8 * i, c)).join("");
    return shade(263, 148, 69) +
      line("M239 117 224 145M275 117 292 145", "$ink", 8) +
      line("M238 117 223 144M274 117 291 144", "$shade", 3.5) +
      turn(8, 258, 89, ellipse(265, 89, 51, 55, "@darkblue") + rings +
        line("M213 66Q226 40 252 38", "$ice", 1.3, .84)) +
      line("M253 90 325 32", "$ink", 5) +
      line("M253 88 325 30", "$cream", 2.2) +
      path("M294 55 297 36 322 16 319 35 338 35 312 55Z", "$dark") +
      path("M294 55 297 36 322 16 319 35Z", "$tone") +
      line("M291 58 328 28", "$cream", 2.5) +
      dot(253, 89, 3, "$ink") +
      glints([[184, 70, .96], [211, 30, .67], [272, 18, .62], [323, 99, 1.14], [335, 75, -1.9], [182, 115, -1.6]]);
  }],

  orbit: [null, () => {
    const stone = path("M265 27 319 68 300 125 239 137 207 84Z", "@porcelain") +
      path("M265 27 268 83 207 84Z", "$snow") +
      path("M265 27 319 68 268 83Z", "$pale") +
      path("M207 84 268 83 239 137Z", "$mid") +
      path("M268 83 319 68 300 125Z", "$shade") +
      path("M239 137 268 83 300 125Z", "$tone") +
      path("M265 27 284 47 268 83Z", "$honey") +
      line("M207 84 268 83 319 68M265 27 268 83 300 125M268 83 239 137", "$snow", 1.4, .7);
    return dot(268, 81, 78, "@halo") +
      turn(-23, 265, 86, `<ellipse cx="265" cy="86" rx="97" ry="35" stroke="$cream" stroke-width="2.2" fill="none" opacity=".7"/>`) +
      turn(9, 264, 87, stone) +
      turn(-23, 265, 86, line("M168 86A97 35 0 0 0 362 86", "$cream", 2.3)) +
      dot(207, 137, 12, "@gold") +
      dot(204, 133, 3, "$cream", .9) +
      dot(322, 40, 8, "@page") +
      dot(340, 97, 6, "$honey") +
      dot(201, 51, 7, "@porcelain") +
      glints([[178, 90, .64], [227, 33, .92], [292, 22, .63], [311, 133, 1.05], [343, 62, .7], [278, 151, -1.7], [174, 55, -1.6]]);
  }],
} as const satisfies Record<string, readonly [Ridge, () => string]>;
export type CoverScene = keyof typeof scenes;

const gradients: Record<string, string[]> = {
  back: ["0 0.4 1 0.08", "$base", "$base", "$tone", "$sky"],
  veil: ["0 0 1 0", "$base:.9", "$base:.9", "$base:.82", "$base:0"],
  halo: ["0 1 1 0", "$snow:0", "$snow:.32"], sun: ["0 0 0 1", "$cream", "$honey:.15"],
  page: ["0 0 .4 1", "$snow", "$cream"], porcelain: ["0 0 .8 1", "$snow", "$ice", "$mid"],
  gold: ["0 .2 .85 1", "$cream", "$honey", "$gold", "#eb8b30"], body: ["0 0 1 .8", "$tone", "$shade", "$dark"],
  darkblue: ["0 0 1 1", "$shade", "$dark", "$ink"], roof: ["0 0 .8 1", "$honey", "$coral", "$rust"],
  heart: ["0 0 1 1", "#ffc4a2", "#ff7375", "#d52c57"], glass: ["0 0 1 1", "#a6ffed", "#55a6cf", "#463979"],
};

// Cache only structural SVG (one template per scene), not every custom colour.
const templates = new Map<CoverScene, string>();
function template(id: CoverScene): string {
  const cached = templates.get(id);
  if (cached) return cached;
  const [phase, draw] = scenes[id];
  const drawing = climate(phase) + draw() + box(0, 0, 194, 172, 0, "@veil");
  const used = new Set([...drawing.matchAll(/@(\w+)/g)].map(a => a[1]));
  const defs = [...used].map(key => {
    const [points, ...colors] = gradients[key];
    const [x1, y1, x2, y2] = points.split(" ");
    const stops = colors.map((v, j) => {
      const [hex, alpha = "1"] = v.split(":");
      const offset = key === "back" ? [0, .34, .72, 1][j] : (j / (colors.length - 1)).toFixed(3);
      return `<stop offset="${offset}" stop-color="${hex}" stop-opacity="${alpha}"/>`;
    }).join("");
    return `<linearGradient id="${id}-${key}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`;
  }).join("\n");
  const body = drawing.replace(/@(\w+)/g, (_, key) => `url(#${id}-${key})`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 172" width="360" height="172" preserveAspectRatio="none" aria-hidden="true">\n<defs>\n${defs}\n</defs>\n${body}\n</svg>`;
  templates.set(id, svg);
  return svg;
}

// Each image is its own SVG document, so gradient references are local to it.
export function artwork(id: CoverScene, hue: string): string {
  if (typeof id !== "string" || !Object.hasOwn(scenes, id)) id = "orbit";
  const colors = paletteFor(hue);
  return template(id).replace(/\$(\w+)/g, (_, key: keyof typeof colors) => colors[key]);
}
