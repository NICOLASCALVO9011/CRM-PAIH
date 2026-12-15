"""Genera public/plantilla-importar-clientes.xlsx, la plantilla para cargar clientes al CRM.
Uso: python3 scripts/crear_plantilla.py  (requiere openpyxl)"""
import json
import unicodedata
import os
import sys
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName

NAVY, TEAL, CHIP, MUTED = "1B3358", "1F9AA0", "EEF2F7", "5A6A80"
FILAS = 1000

CLIENTES = [
    # (encabezado, ancho, obligatorio, nota)
    ("Entidad", 34, True, "Nombre de la clínica, hospital o IPS. No repita la misma entidad en dos filas."),
    ("NIT (sin DV)", 16, False, "Solo el número, sin el dígito de verificación. Puede llevar puntos."),
    ("DV", 6, False, "Dígito de verificación. Se calcula solo con el algoritmo de la DIAN; no lo escriba."),
    ("Tipo", 14, False, "Privada o ESE pública. Si lo deja vacío queda Privada."),
    ("Complejidad", 13, False, "Baja, Mediana o Alta. Si lo deja vacío queda Mediana."),
    ("Departamento", 22, True, "Elija de la lista. Después elija el municipio."),
    ("Municipio", 24, True, "Elija de la lista: muestra solo los municipios del departamento elegido (lista oficial DIVIPOLA del DANE)."),
    ("Sedes", 8, False, "Número de sedes. Si lo deja vacío queda 1."),
    ("Camas", 8, False, ""),
    ("Origen", 14, False, "Cómo llegó el contacto."),
    ("Responsable (correo)", 26, False, "Correo con el que el comercial entra al CRM. Si lo deja vacío queda quien importa."),
    ("Gerente - tratamiento", 14, False, "Doctor, Doctora, Señor, Señora… Va en la propuesta: «Doctora Ana Pérez», «Estimada Dra. Ana Pérez». Déjelo vacío si no lo sabe."),
    ("Gerente - nombre", 26, False, "La propuesta sale a nombre del gerente. Escríbalo sin «Dr.» ni «Dra.»: eso va en Gerente - tratamiento."),
    ("Gerente - cargo", 20, False, "Ej.: Gerente general"),
    ("Gerente - correo", 26, False, ""),
    ("Gerente - teléfono", 16, False, "10 dígitos: celular 3xx o fijo 60x. Ej.: 3001234567"),
    ("Etapa inicial", 18, False, "Dónde está hoy la relación. Si lo deja vacío queda Prospecto. Ganada = ya es cliente."),
    ("Valor mensual estimado", 16, False, "En pesos, sin puntos ni signo. Ej.: 1600000"),
    ("Próxima visita", 14, False, "Fecha. Crea una tarea de visita para el responsable."),
    ("Qué hacer en la visita", 32, False, "Ej.: Presentar el tablero de glosas al gerente"),
    ("Notas", 34, False, ""),
    ("Sistema de información", 24, False, "El sistema que usan hoy (ERP o historia clínica)."),
    ("Versión", 12, False, ""),
    ("Informes actuales", 24, False, "Con qué hacen hoy sus informes. Elija de la lista."),
    ("Contrato vence", 24, False, "Fecha en que vence su contrato actual de informes. El CRM le avisa 90 días antes."),
    ("Mes de presupuesto", 24, False, "Mes en que aprueban el presupuesto. El CRM le avisa 60 días antes."),
]
CONTACTOS = [
    ("Entidad", 34, True, "Debe ser igual al nombre en la hoja Clientes."),
    ("Tratamiento", 14, False, "Doctor, Doctora, Señor, Señora… Déjelo vacío si no lo sabe."),
    ("Nombre", 26, True, "Sin «Dr.» ni «Dra.»: eso va en Tratamiento."),
    ("Cargo", 22, False, ""),
    ("Correo", 26, False, ""),
    ("Teléfono", 16, False, "10 dígitos: celular 3xx o fijo 60x."),
    ("Rol en la compra", 18, False, "Decisor, Influenciador, Usuario técnico u Otro."),
]
LISTAS = {
    "Tipo": ["Privada", "ESE pública"],
    "Complejidad": ["Baja", "Mediana", "Alta"],
    "Origen": ["Referido", "Evento", "Prospección", "Aliado", "Página web", "Otro"],
    "Etapa": ["Prospecto", "Primer contacto", "Demo del tablero", "Propuesta enviada", "Negociación", "Ganada", "Perdida"],
    "Rol": ["Decisor", "Influenciador", "Usuario técnico", "Otro"],
    # La misma lista inicial de Configuración › Reglas › Tratamientos (src/lib/tratamientos.ts).
    "Tratamiento": ["Doctor", "Doctora", "Señor", "Señora", "Ingeniero", "Ingeniera", "Licenciado", "Licenciada"],
}

# Departamentos y municipios: lista DIVIPOLA del DANE (la misma que usa el CRM).
_DIVIPOLA = json.load(open(os.path.join(os.path.dirname(__file__), "..", "src", "data", "divipola.json"), encoding="utf-8"))
def _orden(t):
    return unicodedata.normalize("NFD", t).encode("ascii", "ignore").decode().lower()


DEPTOS = sorted(_DIVIPOLA["d"], key=lambda d: _orden(d[1]))
MUNIS = {}
for codigo, nombre in _DIVIPOLA["m"]:
    MUNIS.setdefault(codigo[:2], []).append(nombre)
for k in MUNIS:
    MUNIS[k].sort(key=_orden)
LISTAS["Departamento"] = [n for _, n in DEPTOS]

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


def lista(ws, col, nombre, total, aviso=False):
    dv = DataValidation(type="list", formula1=f"={nombre}", allow_blank=True, showDropDown=False)
    dv.error = "Elija un valor de la lista." if not aviso else "No está en la lista inicial. Si lo agregó en Configuración del CRM, puede dejarlo."
    dv.errorTitle = "Valor no válido"
    dv.showErrorMessage = True
    if aviso:
        dv.errorStyle = "warning"
    ws.add_data_validation(dv)
    dv.add(f"{col}2:{col}{total}")


wb = Workbook()
ins = wb.active
ins.title = "Instrucciones"
cli = wb.create_sheet("Clientes")
con = wb.create_sheet("Otros contactos")
lst = wb.create_sheet("Listas")

# Listas (oculta) con rangos con nombre
for j, (nombre, vals) in enumerate(LISTAS.items(), 1):
    col = get_column_letter(j)
    lst.cell(row=1, column=j, value=nombre).font = Font(bold=True)
    for i, v in enumerate(vals, 2):
        lst.cell(row=i, column=j, value=v)
    ref = f"Listas!${col}$2:${col}${len(vals) + 1}"
    wb.defined_names["Lista" + nombre] = DefinedName("Lista" + nombre, attr_text=ref)
# Código de cada departamento al lado de su nombre, para la lista dependiente de municipios.
cd = len(LISTAS) + 1
lst.cell(row=1, column=cd, value="Código").font = Font(bold=True)
for i, (codigo, _) in enumerate(DEPTOS, 2):
    lst.cell(row=i, column=cd, value="M_" + codigo)
colD = get_column_letter(list(LISTAS).index("Departamento") + 1)
wb.defined_names["TablaDeptos"] = DefinedName("TablaDeptos", attr_text=f"Listas!${colD}$2:${get_column_letter(cd)}${len(DEPTOS) + 1}")
# Listas de momento de compra, después de la columna de códigos.
EXTRA = {
    "Informes": ["Excel o informes manuales", "Power BI hecho por ellos", "Otro proveedor de tableros", "Informes del propio sistema", "No tienen informes"],
    "Mes": ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"],
}
for j, (nombre, vals) in enumerate(EXTRA.items(), cd + 2):
    col = get_column_letter(j)
    lst.cell(row=1, column=j, value=nombre).font = Font(bold=True)
    for i, v in enumerate(vals, 2):
        lst.cell(row=i, column=j, value=v)
    wb.defined_names["Lista" + nombre] = DefinedName("Lista" + nombre, attr_text=f"Listas!${col}$2:${col}${len(vals) + 1}")
lst.sheet_state = "hidden"

# Municipios (oculta): una columna por departamento, con un rango con nombre M_<código>.
mun = wb.create_sheet("Municipios")
for j, (codigo, nombre) in enumerate(DEPTOS, 1):
    col = get_column_letter(j)
    mun.cell(row=1, column=j, value=nombre).font = Font(bold=True)
    for i, m in enumerate(MUNIS[codigo], 2):
        mun.cell(row=i, column=j, value=m)
    wb.defined_names["M_" + codigo] = DefinedName("M_" + codigo, attr_text=f"Municipios!${col}$2:${col}${len(MUNIS[codigo]) + 1}")
mun.sheet_state = "hidden"

# Clientes
encabezados(cli, CLIENTES, NAVY)
idx = {h: get_column_letter(i) for i, (h, *_ ) in enumerate(CLIENTES, 1)}
lista(cli, idx["Tipo"], "ListaTipo", FILAS)
lista(cli, idx["Complejidad"], "ListaComplejidad", FILAS)
lista(cli, idx["Departamento"], "ListaDepartamento", FILAS)
dep = idx["Departamento"]
mv = DataValidation(type="list", formula1=f'INDIRECT(VLOOKUP(${dep}2,TablaDeptos,2,FALSE))', allow_blank=True)
mv.error = "Elija primero el departamento y luego un municipio de la lista."
mv.errorTitle = "Municipio no válido"
mv.showErrorMessage = True
cli.add_data_validation(mv)
mv.add(f"{idx['Municipio']}2:{idx['Municipio']}{FILAS}")
lista(cli, idx["Origen"], "ListaOrigen", FILAS)
lista(cli, idx["Gerente - tratamiento"], "ListaTratamiento", FILAS, aviso=True)
lista(cli, idx["Etapa inicial"], "ListaEtapa", FILAS)
lista(cli, idx["Informes actuales"], "ListaInformes", FILAS)
lista(cli, idx["Mes de presupuesto"], "ListaMes", FILAS)
for col, fmt in ((idx["Sedes"], "0"), (idx["Camas"], "0"), (idx["Valor mensual estimado"], "#,##0"), (idx["Próxima visita"], "DD/MM/YYYY"), (idx["Contrato vence"], "DD/MM/YYYY")):
    for r in range(2, FILAS + 1):
        cli[f"{col}{r}"].number_format = fmt
fecha = DataValidation(type="date", operator="greaterThan", formula1="DATE(2020,1,1)", allow_blank=True)
fecha.error = "Escriba una fecha, por ejemplo 15/01/2027."
fecha.showErrorMessage = True
cli.add_data_validation(fecha)
fecha.add(f"{idx['Próxima visita']}2:{idx['Próxima visita']}{FILAS}")
fecha.add(f"{idx['Contrato vence']}2:{idx['Contrato vence']}{FILAS}")
num = DataValidation(type="whole", operator="greaterThanOrEqual", formula1="0", allow_blank=True)
num.error = "Escriba solo números, sin puntos ni signo."
num.showErrorMessage = True
cli.add_data_validation(num)
for k in ("Sedes", "Camas", "Valor mensual estimado"):
    num.add(f"{idx[k]}2:{idx[k]}{FILAS}")
for i, (h, w, req, nota) in enumerate(CLIENTES, 1):
    if nota:
        from openpyxl.comments import Comment
        cli.cell(row=1, column=i).comment = Comment(nota, "CRM")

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
    cli[f"{idx['Gerente - teléfono']}{r}"].number_format = "@"

# Otros contactos
encabezados(con, CONTACTOS, NAVY)
dv = DataValidation(type="list", formula1=f"=Clientes!$A$2:$A${FILAS}", allow_blank=False)
dv.error = "Escriba una entidad que exista en la hoja Clientes."
dv.showErrorMessage = True
dv.errorStyle = "warning"
con.add_data_validation(dv)
dv.add(f"A2:A{FILAS}")
cidx = {h: get_column_letter(i) for i, (h, *_ ) in enumerate(CONTACTOS, 1)}
lista(con, cidx["Rol en la compra"], "ListaRol", FILAS)
lista(con, cidx["Tratamiento"], "ListaTratamiento", FILAS, aviso=True)
for r in range(2, FILAS + 1):
    con[f"{cidx['Teléfono']}{r}"].number_format = "@"
from openpyxl.comments import Comment
for i, (h, w, req, nota) in enumerate(CONTACTOS, 1):
    if nota:
        con.cell(row=1, column=i).comment = Comment(nota, "CRM")

# Instrucciones
ins.column_dimensions["A"].width = 4
ins.column_dimensions["B"].width = 30
ins.column_dimensions["C"].width = 90
ins.sheet_view.showGridLines = False
ins["B2"] = "Plantilla para cargar clientes al CRM"
ins["B2"].font = Font(bold=True, size=16, color=NAVY)
ins["B3"] = "Llene las hojas Clientes y Otros contactos, guarde el archivo y súbalo en el CRM: Entidades › Importar desde Excel."
ins["B3"].font = Font(color=MUTED)
filas = [
    ("Cómo llenarla", None),
    ("Una fila por entidad", "En la hoja Clientes va una fila por clínica u hospital, con su gerente. Son obligatorios el nombre de la entidad, el departamento y el municipio (columnas verdes)."),
    ("NIT y dígito de verificación", "Escriba el NIT sin el dígito de verificación. La columna DV lo calcula sola con el algoritmo de la DIAN y el CRM lo guarda como 900123456-8."),
    ("Departamento y municipio", "Elija primero el departamento y después el municipio: la lista muestra solo los municipios de ese departamento, con los nombres oficiales del DANE (por ejemplo Santiago de Cali o San José de Cúcuta)."),
    ("Listas desplegables", "Tipo, Complejidad, Gerente - tratamiento, Departamento, Municipio, Origen, Etapa inicial, Informes actuales y Mes de presupuesto tienen lista: haga clic en la celda y elija. Con el mes en que aprueban el presupuesto y la fecha en que vence su contrato actual de informes, el CRM le recuerda llamar a tiempo."),
    ("Tratamiento", "Elija Doctor, Doctora, Señor, Señora… para el gerente y para cada contacto: la propuesta dice «Doctora Ana Pérez» y empieza «Estimada Dra. Ana Pérez:». Escriba el nombre sin «Dr.» ni «Dra.». Si no lo sabe, déjelo vacío. Si la entidad ya está en el CRM y su gerente no tiene tratamiento, se le completa."),
    ("Teléfonos y correos", "Los teléfonos llevan 10 dígitos (celular 3xx o fijo 60x). El CRM avisa si un teléfono o correo no parece válido."),
    ("Más contactos", "Si la entidad tiene más personas (subgerente, jefe de facturación, etc.), agréguelas en la hoja Otros contactos con el mismo nombre de entidad."),
    ("Próxima visita", "Si pone una fecha, el CRM crea una tarea de visita para el responsable, con el texto de «Qué hacer en la visita»."),
    ("Etapa inicial", "Crea una oportunidad en esa etapa. Use Ganada para quien ya es cliente. Si deja Etapa, Valor y Próxima visita vacíos, la entidad entra con una oportunidad en Prospecto."),
    ("Responsable", "Escriba el correo con el que el comercial entra al CRM. Si lo deja vacío, queda quien hace la importación."),
    ("Antes de guardar", "El CRM revisa el archivo y muestra los errores por fila antes de guardar. Nada se guarda hasta que usted confirme."),
    ("Entidades repetidas", "Si una entidad ya existe en el CRM con el mismo NIT o el mismo nombre, no se crea de nuevo: el CRM solo completa los datos que le falten (NIT, camas, gerente, sistema, presupuesto). Si el nombre se parece mucho al de una que ya existe, se la muestra para que usted decida."),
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
ejemplo = ["Clínica San Rafael S.A.S.", "900.123.456", "8 (se calcula solo)", "Privada", "Mediana", "Risaralda", "Pereira", 2, 120, "Referido",
           "laura@paih.co", "Doctora", "Marta Ruiz", "Gerente general", "gerencia@clinicasanrafael.co", "3001112233",
           "Primer contacto", 1600000, "15/01/2027", "Presentar el tablero de glosas", "", "ERP propio", "2024.1", "Excel o informes manuales", "30/06/2027", "Octubre"]
for i, (h, *_ ) in enumerate(CLIENTES):
    ins.cell(row=r + i, column=2, value=h).font = Font(color=MUTED)
    ins.cell(row=r + i, column=3, value=ejemplo[i]).alignment = Alignment(horizontal="left")
ins.cell(row=r + len(CLIENTES) + 1, column=2, value="No escriba el ejemplo en la hoja Clientes: es solo una guía.").font = Font(italic=True, color=MUTED)

wb.active = 1
out = sys.argv[1] if len(sys.argv) > 1 else "public/plantilla-importar-clientes.xlsx"
wb.save(out)
print("ok", out)
