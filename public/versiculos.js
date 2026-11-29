// Versículos sobre la buena administración del dinero.
// Texto: Biblia Reina-Valera 1909 (dominio público). Se modernizó solo la acentuación
// de las conjunciones y preposiciones sueltas ("á" → "a", "ó" → "o"), como en las ediciones actuales.
export const TEMAS = {
  planificacion: 'Planificación',
  ahorro: 'Ahorro',
  deudas: 'Deudas',
  generosidad: 'Generosidad',
  contentamiento: 'Contentamiento',
  confianza: 'Confianza en Dios',
  fidelidad: 'Fidelidad',
};

export const VERSICULOS = [
  { ref: 'Lucas 14:28', tema: 'planificacion', texto: 'Porque ¿cuál de vosotros, queriendo edificar una torre, no cuenta primero sentado los gastos, si tiene lo que necesita para acabarla?' },
  { ref: 'Proverbios 21:5', tema: 'planificacion', texto: 'Los pensamientos del solícito ciertamente van a abundancia; mas todo presuroso, indefectiblemente a pobreza.' },
  { ref: 'Proverbios 27:23', tema: 'planificacion', texto: 'Considera atentamente el aspecto de tus ovejas; pon tu corazón a tus rebaños.' },
  { ref: 'Proverbios 22:3', tema: 'planificacion', texto: 'El avisado ve el mal, y escóndese: mas los simples pasan, y reciben el daño.' },
  { ref: 'Proverbios 21:20', tema: 'ahorro', texto: 'Tesoro codiciable y pingüe hay en la casa del sabio; mas el hombre insensato lo disipará.' },
  { ref: 'Proverbios 13:11', tema: 'ahorro', texto: 'Disminuiránse las riquezas de vanidad: empero multiplicará el que allega con su mano.' },
  { ref: 'Proverbios 6:6-8', tema: 'ahorro', texto: 'Ve a la hormiga, oh perezoso, mira sus caminos, y sé sabio; la cual no teniendo capitán, ni gobernador, ni señor, prepara en el verano su comida y allega en el tiempo de la siega su mantenimiento.' },
  { ref: 'Proverbios 22:7', tema: 'deudas', texto: 'El rico se enseñoreará de los pobres; y el que toma prestado, siervo es del que empresta.' },
  { ref: 'Romanos 13:8', tema: 'deudas', texto: 'No debáis a nadie nada, sino amaros unos a otros; porque el que ama al prójimo, cumplió la ley.' },
  { ref: 'Proverbios 3:9', tema: 'generosidad', texto: 'Honra a Jehová de tu sustancia, y de las primicias de todos tus frutos.' },
  { ref: 'Malaquías 3:10', tema: 'generosidad', texto: 'Traed todos los diezmos al alfolí, y haya alimento en mi casa; y probadme ahora en esto, dice Jehová de los ejércitos, si no os abriré las ventanas de los cielos, y vaciaré sobre vosotros bendición hasta que sobreabunde.' },
  { ref: '2 Corintios 9:7', tema: 'generosidad', texto: 'Cada uno como propuso en su corazón: no con tristeza, o por necesidad; porque Dios ama el dador alegre.' },
  { ref: '2 Corintios 9:6', tema: 'generosidad', texto: 'Esto empero digo: El que siembra escasamente, también segará escasamente; y el que siembra en bendiciones, en bendiciones también segará.' },
  { ref: 'Hebreos 13:5', tema: 'contentamiento', texto: 'Sean las costumbres vuestras sin avaricia; contentos de lo presente; porque él dijo: No te desampararé, ni te dejaré.' },
  { ref: 'Filipenses 4:11', tema: 'contentamiento', texto: 'No lo digo en razón de indigencia, pues he aprendido a contentarme con lo que tengo.' },
  { ref: '1 Timoteo 6:6', tema: 'contentamiento', texto: 'Empero grande granjería es la piedad con contentamiento.' },
  { ref: '1 Timoteo 6:7', tema: 'contentamiento', texto: 'Porque nada hemos traído a este mundo, y sin duda nada podremos sacar.' },
  { ref: '1 Timoteo 6:10', tema: 'contentamiento', texto: 'Porque el amor del dinero es la raíz de todos los males: el cual codiciando algunos, se descaminaron de la fe, y fueron traspasados de muchos dolores.' },
  { ref: 'Eclesiastés 5:10', tema: 'contentamiento', texto: 'El que ama el dinero, no se hartará de dinero; y el que ama el mucho tener, no sacará fruto. También esto es vanidad.' },
  { ref: 'Mateo 6:21', tema: 'confianza', texto: 'Porque donde estuviere vuestro tesoro, allí estará vuestro corazón.' },
  { ref: 'Mateo 6:33', tema: 'confianza', texto: 'Mas buscad primeramente el reino de Dios y su justicia, y todas estas cosas os serán añadidas.' },
  { ref: 'Filipenses 4:19', tema: 'confianza', texto: 'Mi Dios, pues, suplirá todo lo que os falta conforme a sus riquezas en gloria en Cristo Jesús.' },
  { ref: '1 Timoteo 6:17', tema: 'confianza', texto: 'A los ricos de este siglo manda que no sean altivos, ni pongan la esperanza en la incertidumbre de las riquezas, sino en el Dios vivo, que nos da todas las cosas en abundancia de que gocemos.' },
  { ref: 'Lucas 16:10', tema: 'fidelidad', texto: 'El que es fiel en lo muy poco, también en lo más es fiel: y el que en lo muy poco es injusto, también en lo más es injusto.' },
];

// Mismo versículo durante todo el día; cambia cada día.
export function indiceDelDia(fecha) {
  const [a, m, d] = fecha.split('-').map(Number);
  const dias = Math.floor(Date.UTC(a, m - 1, d) / 86_400_000);
  return ((dias * 7) % VERSICULOS.length + VERSICULOS.length) % VERSICULOS.length;
}
