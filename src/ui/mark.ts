/**
 * ght's mark: two lanes of a commit graph, one branching off and coming back,
 * on chromokit's dark plate — the header's, About's and the sign-in's.
 */
export function mark(): SVGElement {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '0 0 64 64')
  svg.innerHTML =
    "<rect width='64' height='64' rx='14' fill='#17181a'/>" +
    "<path d='M22 14v36M22 24c0 8 20 6 20 16v10' fill='none' stroke='#6ba4e8' stroke-width='5' stroke-linecap='round'/>" +
    "<circle cx='22' cy='18' r='5' fill='#17181a' stroke='#ffffff' stroke-width='4'/>" +
    "<circle cx='42' cy='46' r='5' fill='#17181a' stroke='#fe7ca1' stroke-width='4'/>"
  return svg
}
