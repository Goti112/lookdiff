# lookdiff

**`git diff`, pero para el aspecto de tu app.**

<picture><source media="(prefers-color-scheme: dark)" srcset=".github/images/report-dark.png"><img src=".github/images/report-light.png" alt="El informe: una tienda antes y después de un cambio, con dos nombres de producto que ahora se pisan marcados en rojo"></picture>

[![CI](https://github.com/Goti112/lookdiff/actions/workflows/ci.yml/badge.svg)](https://github.com/Goti112/lookdiff/actions/workflows/ci.yml) · [English](README.md)

Cambias una clase en un componente compartido. En el diff del código es una línea. ¿Qué les ha hecho a las otras diecinueve páginas?

```text
$ lookdiff

  teacup · your changes vs the last commit (c8e2a3e)

  ⚠ 1 thing looks broken
    Text overlaps   every page

  ● 1 thing changed
    “See the collection” button changed color   every page

  Checked in 8 s
```

Después se abre un informe en el navegador, con el antes y el después lado a lado y alineados por lo que no ha cambiado. Con la F alternas entre los dos, o arrastras un deslizador por encima. La herramienta está en inglés.

## Qué hace

Arranca tu app dos veces, una como estaba en el último commit y otra con tus cambios, sigue los enlaces desde `/` y compara cada página en escritorio, en móvil y, si tu app lo tiene, en modo oscuro.

- **Dice qué se ha roto**, con palabras: texto que se pisa, se corta o no se lee, contenido más ancho que la pantalla, imágenes que no cargan, cosas que desaparecen o quedan tapadas. Si tu código tiene un error, te lo enseña.
- **Una línea por causa.** Si un cambio aparece en doce páginas, se cuenta una vez. Lo que solo se ha desplazado no es un cambio.
- **Ve lo que hay detrás del login.** Ejecuta `lookdiff --login` una vez, entra tú en la ventana que se abre y comparará también tus páginas privadas.
- **Sin configurar nada**, sin cuenta y sin imágenes de referencia que guardar.
- **Nunca toca tus archivos.** Trabaja con copias temporales y las borra al cerrar. Nada sale de tu ordenador.

## Instalación

Necesitas Linux o macOS, Node 20.12 o posterior y Google Chrome.

```sh
npm install -g https://github.com/Goti112/lookdiff/releases/download/v0.1.0/lookdiff-0.1.0.tgz
```

Después ejecuta `lookdiff` en la carpeta de una app de Next.js o Vite que esté en un repositorio git y tenga las dependencias instaladas.

## Opciones

| | |
|---|---|
| `--base main` | comparar con otro commit o rama |
| `--pages /,/pricing` | mirar solo estas páginas |
| `--max 40` | cuántas páginas mirar como máximo (20 por defecto) |
| `--login` | entrar en tu app desde una ventana; lo recuerda para las siguientes veces |
| `--logout` | olvidar esa sesión |
| `--no-open` | no abrir el informe automáticamente |

Déjalo abierto mientras trabajas: pulsa Enter, o **Check again** en el informe, para ver tus últimos cambios.

En un script o en CI escribe el resultado y termina con `0` (nada roto), `1` (algo parece roto) o `2` (no ha podido mirarlo todo).

## Cómo funciona

```mermaid
flowchart LR
  A[último commit] --> C[copia, servidor propio]
  B[tus cambios] --> D[copia, servidor propio]
  C --> E[Chrome: foto + cada elemento]
  D --> E
  E --> F[empareja los elementos]
  F --> G[vuelve a mirar:<br>¿qué varía solo?]
  G --> H[una línea por causa]
```

| | |
|---|---|
| [`project.ts`](src/project.ts) | hace las dos copias y las arranca |
| [`capture.ts`](src/capture.ts) | prepara una página y le hace la foto |
| [`snapshot.ts`](src/snapshot.ts) | anota qué es, qué dice y qué aspecto tiene cada elemento |
| [`match.ts`](src/match.ts), [`compare.ts`](src/compare.ts) | encuentran el mismo elemento en las dos versiones y dicen qué ha cambiado y qué se ha roto |
| [`session.ts`](src/session.ts) | elige las páginas y lo une todo |
| [`login.ts`](src/login.ts) | guarda tu sesión |

## Por qué está hecho así

- **Elementos, no solo píxeles.** Comparar fotos dice que algo es distinto. Emparejar los elementos de las dos versiones dice *cuál*, y descarta lo que solo se ha movido porque algo de encima ha crecido.
- **La misma página tiene que dar la misma foto.** El reloj de la página está parado, el azar es fijo y las animaciones van a su final. Antes de decir que algo ha cambiado, vuelve a mirar y descarta lo que varía solo.
- **Nunca envía nada a tu app.** Solo pasan las peticiones `GET` y los sockets están bloqueados, así que abrir tus páginas no hace un pedido.
- **Nunca ve tu contraseña.** La escribes tú en la ventana. Lo que se guarda son las cookies y el almacenamiento de `localhost`, en un archivo de tu carpeta de caché que solo tú puedes leer.

## Tests

```sh
git clone https://github.com/Goti112/lookdiff.git && cd lookdiff
npm install
npm test         # 179 tests, con páginas reales en Chrome
npm run bench    # 20 cosas que se rompen y 10 cambios inofensivos
```

Uno de los tests abre una ventana, así que en tu ordenador solo se ejecuta con `WINDOW=1 npm test`.

El benchmark hace un cambio cada vez en una tienda de ejemplo. Tiene que encontrar cada una de las 20 roturas, en el elemento correcto y con el nombre correcto, y callar con los 10 cambios inofensivos. Los dos se ejecutan con cada cambio, en Linux y en macOS.

## Conviene saber

- Las dos versiones usan la base de datos y los servicios de tu `.env`. Una página que escribe solo con abrirse seguirá escribiendo.
- Si tu app solo te deja entrar en su dirección habitual, arráncala como siempre y escribe esa dirección en la ventana que abre `--login`: la sesión sirve también para las copias. Google puede negarse a iniciar sesión desde esa ventana; entra de otra manera.
- De las páginas de un mismo tipo, como `/post/1` y `/post/2`, mira dos y te dice cuántas ha dejado fuera.
- Todavía no funciona con una app dentro de un workspace de pnpm, que guarda las dependencias fuera de su carpeta.
- Una caja que hace scroll en lugar de la página, como en muchos paneles, se ve entera. En las más pequeñas, como una tabla con su propio scroll, también se compara lo que no se ve, pero la foto solo muestra la caja.
- Los datos en vivo que llegan por WebSocket no aparecen en ninguna de las dos versiones.

## Licencia

[MIT](LICENSE)
