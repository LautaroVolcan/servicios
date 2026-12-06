# Servicios

Webapp mínima para anotar las facturas de servicios de casa (Internet, Luz, Gas, Agua, Aquaservice, Gas extra y otros), ver el historial y un dashboard. Mobile first, instalable como app (Compartir → Añadir a pantalla de inicio).

- **App**: este repo, publicado con GitHub Pages. HTML/CSS/JS sin dependencias ni build.
- **Datos**: `data.json` en el repo privado `servicios-data`. La app lo lee y escribe con la API de GitHub usando un token *fine-grained* limitado a ese repo (Contents: read & write). El token queda guardado solo en el navegador de cada dispositivo.

## Formato de `data.json`

```json
{
  "version": 1,
  "defaultPeople": 5,
  "months": {
    "2026-12": {
      "people": 5,
      "bills": { "internet": 31, "gas": 107, "luz": null },
      "others": [{ "id": "a1b2", "label": "Aceite", "amount": 20 }],
      "updatedAt": 0
    }
  }
}
```

`null` = factura pendiente (sabés que viene pero todavía no tiene importe). Categoría ausente = ese mes no hubo factura.
Cada mes guarda su propio número de personas, así que cambiar el reparto no altera el historial.
