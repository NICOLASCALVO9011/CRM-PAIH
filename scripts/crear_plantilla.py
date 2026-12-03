"""Genera public/plantilla-importar-clientes.xlsx, la plantilla para cargar clientes al CRM.
Uso: python3 scripts/crear_plantilla.py  (requiere openpyxl)"""
import sys
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter

NAVY, TEAL, CHIP, MUTED = "1B3358", "1F9AA0", "EEF2F7", "5A6A80"
FILAS = 1000

CLIENTES = [
    # (encabezado, ancho, obligatorio, nota)
    ("Entidad", 34, True, "Nombre de la clínica, hospital o IPS. No repita la misma entidad en dos filas."),
    ("NIT (sin DV)", 16, False, "Solo el número, sin el dígito de verificación. Puede llevar puntos."),
    ("DV", 6, False, "Dígito de verificación. Se calcula solo con el algoritmo de la DIAN; no lo escriba."),
    ("Tipo", 14, False, "Privada o ESE pública. Si lo deja vacío queda Privada."),
    ("Complejidad", 13, False, "Baja, Mediana o Alta. Si lo deja vacío queda Mediana."),
    ("Ciudad", 18, False, ""),
    ("Departamento", 20, False, ""),
    ("Sedes", 8, False, "Número de sedes. Si lo deja vacío queda 1."),
    ("Camas", 8, False, ""),
    ("Origen", 14, False, "Cómo llegó el contacto."),
    ("Responsable (correo)", 26, False, "Correo con el que el comercial entra al CRM. Si lo deja vacío queda quien importa."),
    ("Gerente - nombre", 26, False, "La propuesta sale a nombre del gerente."),
    ("Gerente - cargo", 20, False, "Ej.: Gerente general"),
    ("Gerente - correo", 26, False, ""),
    ("Gerente - teléfono", 16, False, ""),
    ("Etapa inicial", 18, False, "Dónde está hoy la relación. Si lo deja vacío queda Prospecto. Ganada = ya es cliente."),
    ("Valor mensual estimado", 16, False, "En pesos, sin puntos ni signo. Ej.: 1600000"),
    ("Próxima visita", 14, False, "Fecha. Crea una tarea de visita para el responsable."),
    ("Qué hacer en la visita", 32, False, "Ej.: Presentar el tablero de glosas al gerente"),
    ("Notas", 34, False, ""),
]
CONTACTOS = [
    ("Entidad", 34, True, "Debe ser igual al nombre en la hoja Clientes."),
    ("Nombre", 26, True, ""),
    ("Cargo", 22, False, ""),
    ("Correo", 26, False, ""),
    ("Teléfono", 16, False, ""),
    ("Rol en la compra", 18, False, "Decisor, Influenciador, Usuario técnico u Otro."),
]
LISTAS = {
    "Tipo": ["Privada", "ESE pública"],
    "Complejidad": ["Baja", "Mediana", "Alta"],
    "Origen": ["Referido", "Evento", "Prospección", "Aliado", "Página web", "Otro"],
    "Etapa": ["Prospecto", "Primer contacto", "Demo del tablero", "Propuesta enviada", "Negociación", "Ganada", "Perdida"],
    "Rol": ["Decisor", "Influenciador", "Usuario técnico", "Otro"],
    "Departamento": ["Amazonas", "Antioquia", "Arauca", "Atlántico", "Bogotá D.C.", "Bolívar", "Boyacá", "Caldas", "Caquetá",
                     "Casanare", "Cauca", "Cesar", "Chocó", "Córdoba", "Cundinamarca", "Guainía", "Guaviare", "Huila",
                     "La Guajira", "Magdalena", "Meta", "Nariño", "Norte de Santander", "Putumayo", "Quindío", "Risaralda",
                     "San Andrés y Providencia", "Santander", "Sucre", "Tolima", "Valle del Cauca", "Vaupés", "Vichada"],
}

thin = Side(style="thin", color="D5DEEA")
borde = Border(left=thin, right=thin, top=thin, bottom=thin)


def encabezados(ws, cols, color):
    for i, (h, w, req, nota) in enumerate(cols, 1):
        c = ws.cell(row=1, column=i, value=h + (" *" if req else ""))
        c.font = Font(bold=True, color="FFFFFF", name="Calibri", size=11)
        c.fill = PatternFill("solid", fgColor=color if not req else TEAL)
        c.alignment = Alignment(vertical="center", wrap_text=True)
        c.border = borde
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.row_dimensions[1].height = 34
    ws.freeze_panes = "B2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(cols))}1"


def lista(ws, col, nombre, total):
    dv = DataValidation(type="list", formula1=f"={nombre}", allow_blank=True, showDropDown=False)
    dv.error = "Elija un valor de la lista."
    dv.errorTitle = "Valor no válido"
    dv.showErrorMessage = True
    ws.add_data_validation(dv)
    dv.add(f"{col}2:{col}{total}")


wb = Workbook()
ins = wb.active
ins.title = "Instrucciones"
cli = wb.create_sheet("Clientes")
con = wb.create_sheet("Otros contactos")
lst = wb.create_sheet("Listas")

# Listas (oculta) con rangos con nombre
from openpyxl.workbook.defined_name import DefinedName
for j, (nombre, vals) in enumerate(LISTAS.items(), 1):
    col = get_column_letter(j)
    lst.cell(row=1, column=j, value=nombre).font = Font(bold=True)
    for i, v in enumerate(vals, 2):
        lst.cell(row=i, column=j, value=v)
    ref = f"Listas!${col}$2:${col}${len(vals) + 1}"
    wb.defined_names["Lista" + nombre] = DefinedName("Lista" + nombre, attr_text=ref)
lst.sheet_state = "hidden"

# Clientes
encabezados(cli, CLIENTES, NAVY)
idx = {h: get_column_letter(i) for i, (h, *_ ) in enumerate(CLIENTES, 1)}
lista(cli, idx["Tipo"], "ListaTipo", FILAS)
lista(cli, idx["Complejidad"], "ListaComplejidad", FILAS)
lista(cli, idx["Departamento"], "ListaDepartamento", FILAS)
lista(cli, idx["Origen"], "ListaOrigen", FILAS)
lista(cli, idx["Etapa inicial"], "ListaEtapa", FILAS)
for col, fmt in ((idx["Sedes"], "0"), (idx["Camas"], "0"), (idx["Valor mensual estimado"], "#,##0"), (idx["Próxima visita"], "DD/MM/YYYY")):
    for r in range(2, FILAS + 1):
        cli[f"{col}{r}"].number_format = fmt
fecha = DataValidation(type="date", operator="greaterThan", formula1="DATE(2020,1,1)", allow_blank=True)
fecha.error = "Escriba una fecha, por ejemplo 15/01/2027."
fecha.showErrorMessage = True
cli.add_data_validation(fecha)
fecha.add(f"{idx['Próxima visita']}2:{idx['Próxima visita']}{FILAS}")
num = DataValidation(type="whole", operator="greaterThanOrEqual", formula1="0", allow_blank=True)
num.error = "Escriba solo números, sin puntos ni signo."
num.showErrorMessage = True
cli.add_data_validation(num)
for k in ("Sedes", "Camas", "Valor mensual estimado"):
    num.add(f"{idx[k]}2:{idx[k]}{FILAS}")
for i, (h, w, req, nota) in enumerate(CLIENTES, 1):
    if nota:
        from openpyxl.comments import Comment
        cli.cell(row=1, column=i).comment = Comment(nota, "PAIH")

# Dígito de verificación (DIAN): pesos 3,7,13,...,71 de derecha a izquierda; r = suma mod 11; DV = 11 - r si r > 1, si no r.
nit, dvc = idx["NIT (sin DV)"], idx["DV"]
gris = PatternFill("solid", fgColor=CHIP)
for r in range(2, FILAS + 1):
    base = f'SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(LEFT({nit}{r}&"",FIND("-",{nit}{r}&"-")-1),".","")," ",""),",","")'
    suma = (f'SUMPRODUCT(--MID(RIGHT(REPT("0",15)&{base},15),{{1,2,3,4,5,6,7,8,9,10,11,12,13,14,15}},1),'
            '{71,67,59,53,47,43,41,37,29,23,19,17,13,7,3})')
    c = cli[f"{dvc}{r}"]
    c.value = f'=IF({nit}{r}="","",IFERROR(IF(MOD({suma},11)>1,11-MOD({suma},11),MOD({suma},11)),"Revisar"))'
    c.fill = gris
    c.alignment = Alignment(horizontal="center")
    cli[f"{nit}{r}"].number_format = "@"

# Otros contactos
encabezados(con, CONTACTOS, NAVY)
dv = DataValidation(type="list", formula1=f"=Clientes!$A$2:$A${FILAS}", allow_blank=False)
dv.error = "Escriba una entidad que exista en la hoja Clientes."
dv.showErrorMessage = True
dv.errorStyle = "warning"
con.add_data_validation(dv)
dv.add(f"A2:A{FILAS}")
lista(con, "F", "ListaRol", FILAS)
from openpyxl.comments import Comment
for i, (h, w, req, nota) in enumerate(CONTACTOS, 1):
    if nota:
        con.cell(row=1, column=i).comment = Comment(nota, "PAIH")

# Instrucciones
ins.column_dimensions["A"].width = 4
ins.column_dimensions["B"].width = 30
ins.column_dimensions["C"].width = 90
ins.sheet_view.showGridLines = False
ins["B2"] = "Plantilla para cargar clientes al CRM PAIH"
ins["B2"].font = Font(bold=True, size=16, color=NAVY)
ins["B3"] = "Llene las hojas Clientes y Otros contactos, guarde el archivo y súbalo en el CRM: Entidades › Importar desde Excel."
ins["B3"].font = Font(color=MUTED)
filas = [
    ("Cómo llenarla", None),
    ("Una fila por entidad", "En la hoja Clientes va una fila por clínica u hospital, con su gerente. Solo el nombre de la entidad es obligatorio (columna verde)."),
    ("NIT y dígito de verificación", "Escriba el NIT sin el dígito de verificación. La columna DV lo calcula sola con el algoritmo de la DIAN y el CRM lo guarda como 900123456-8."),
    ("Listas desplegables", "Tipo, Complejidad, Departamento, Origen y Etapa inicial tienen lista: haga clic en la celda y elija."),
    ("Más contactos", "Si la entidad tiene más personas (subgerente, jefe de facturación, etc.), agréguelas en la hoja Otros contactos con el mismo nombre de entidad."),
    ("Próxima visita", "Si pone una fecha, el CRM crea una tarea de visita para el responsable, con el texto de «Qué hacer en la visita»."),
    ("Etapa inicial", "Crea una oportunidad en esa etapa. Use Ganada para quien ya es cliente. Si deja Etapa, Valor y Próxima visita vacíos, la entidad entra con una oportunidad en Prospecto."),
    ("Responsable", "Escriba el correo con el que el comercial entra al CRM. Si lo deja vacío, queda quien hace la importación."),
    ("Antes de guardar", "El CRM revisa el archivo y muestra los errores por fila antes de guardar. Nada se guarda hasta que usted confirme."),
    ("Entidades repetidas", "Si una entidad ya existe en el CRM con el mismo NIT o el mismo nombre, se omite y se avisa, para no duplicarla."),
    ("Ejemplo de una fila", None),
]
r = 5
for a, b in filas:
    if b is None:
        ins.cell(row=r, column=2, value=a).font = Font(bold=True, size=12, color=TEAL)
        r += 1
        continue
    ins.cell(row=r, column=2, value=a).font = Font(bold=True, color=NAVY)
    c = ins.cell(row=r, column=3, value=b)
    c.alignment = Alignment(wrap_text=True, vertical="top")
    ins.row_dimensions[r].height = 32
    r += 1
ejemplo = ["Clínica San Rafael S.A.S.", "900.123.456", "8 (se calcula solo)", "Privada", "Mediana", "Pereira", "Risaralda", 2, 120, "Referido",
           "laura@paih.co", "Dra. Marta Ruiz", "Gerente general", "gerencia@clinicasanrafael.co", "3001112233",
           "Primer contacto", 1600000, "15/01/2027", "Presentar el tablero de glosas", ""]
for i, (h, *_ ) in enumerate(CLIENTES):
    ins.cell(row=r + i, column=2, value=h).font = Font(color=MUTED)
    ins.cell(row=r + i, column=3, value=ejemplo[i]).alignment = Alignment(horizontal="left")
ins.cell(row=r + len(CLIENTES) + 1, column=2, value="No escriba el ejemplo en la hoja Clientes: es solo una guía.").font = Font(italic=True, color=MUTED)

wb.active = 1
out = sys.argv[1] if len(sys.argv) > 1 else "public/plantilla-importar-clientes.xlsx"
wb.save(out)
print("ok", out)
