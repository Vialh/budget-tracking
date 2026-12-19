package app.budgetly

import android.app.Activity
import android.app.DatePickerDialog
import android.content.ClipData
import android.content.Intent
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.text.InputFilter
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.*
import androidx.core.content.FileProvider
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONObject
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import java.util.concurrent.Executors

private const val CAMERA=10
private const val PICK=11
private val manila=ZoneId.of("Asia/Manila")

class EntryActivity:Activity(){
    private val purple=Color.rgb(78,67,211)
    private val ink=Color.rgb(27,27,49)
    private lateinit var page:LinearLayout
    private lateinit var amount:EditText
    private lateinit var merchant:EditText
    private lateinit var wallet:Spinner
    private lateinit var kind:Spinner
    private lateinit var category:Spinner
    private lateinit var dateButton:Button
    private lateinit var save:Button
    private lateinit var status:TextView
    private lateinit var wallets:List<String>
    private var date=LocalDate.now(manila)
    private val mode by lazy { intent.getStringExtra("mode") ?: "manual" }
    private var source="manual"
    private var capture:File?=null
    private var scanning=false
    private val decoder=Executors.newSingleThreadExecutor()
    private val key=UUID.randomUUID().toString().replace("-","")+UUID.randomUUID().toString().replace("-","")
    private val expenseLabels=listOf("Other","Food & Drink","Transportation","Shopping","Education","Subscription")
    private val incomeLabels=listOf("Other income","Salary","Allowance","Investment")
    private var pairing=""
    private fun dp(n:Int)=(n*resources.displayMetrics.density).toInt()
    private fun <T:View> add(v:T, gap:Int=8):T{
        page.addView(v,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(gap)})
        return v
    }
    private fun label(s:String,size:Int=15,color:Int=ink)=add(TextView(this).apply{
        text=s; textSize=size.toFloat(); setTextColor(color)
        if(size>=18)typeface=Typeface.DEFAULT_BOLD
    },12)
    private fun button(title:String,primary:Boolean=false,click:()->Unit)=add(Button(this).apply{
        text=title;isAllCaps=false;setTextColor(if(primary) Color.WHITE else purple)
        background=GradientDrawable().apply{cornerRadius=dp(16).toFloat();setColor(if(primary) purple else Color.rgb(235,233,255))}
        setOnClickListener {if(!scanning) click()}
    })
    private fun choices(options:List<String>)=ArrayAdapter(this,android.R.layout.simple_spinner_dropdown_item,options)
    private fun dropdown(title:String,options:List<String>):Spinner{
        label(title,13,purple)
        return add(Spinner(this).apply{adapter=choices(options);minimumHeight=dp(48);contentDescription=title},0)
    }
    private fun notifyUser(s:String){ status.text=s;status.announceForAccessibility(s) }
    private fun changeDate(d:LocalDate){date=d;dateButton.text=date.toString()}
    override fun onCreate(saved:Bundle?){
        super.onCreate(saved)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val prefs=state()
        pairing=prefs.optString("token")
        val links=prefs.optJSONArray("wallets")
        wallets=if(links==null)listOf("GCash") else (0 until links.length()).map{links.getString(it)}
        page=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(dp(22),dp(12),dp(22),dp(32))}
        setContentView(ScrollView(this).apply{
            setBackgroundColor(Color.WHITE)
            setOnApplyWindowInsetsListener{v,i->v.setPadding(0,i.systemWindowInsetTop,0,i.systemWindowInsetBottom);i}
            addView(page)
        })
        label("BUDGETLY   /   "+(if(pairing.isEmpty())"PREVIEW" else "NEW TRANSACTION"),13,purple)
        label(when(mode){"receipt"->"Scan receipt";"screenshot"->"Payment screenshot";"paste"->"Paste text";else->"Quick Add"},26)
        if(mode=="receipt"||mode=="screenshot"){
            label("Images are read on your phone. Only the details you confirm sync to Budgetly.",14)
            if(mode=="receipt")button("Take a photo"){camera()}
            button(if(mode=="receipt")"Choose receipt photo" else "Choose screenshot"){pick()}
        }else if(mode=="paste"){
            val message=add(EditText(this).apply{
                hint="Paste a payment message";minLines=2;maxLines=5
                filters=arrayOf(InputFilter.LengthFilter(2000))
                inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO
            })
            button("Read message"){read(message.text.toString());message.text.clear()}
        }
        status=label(if(pairing.isEmpty())"Preview only. Pair your phone to save." else "Check the details before saving.",14,purple)
        amount=add(EditText(this).apply{
            hint="Amount (₱)";contentDescription="Amount in pesos";textSize=25f
            inputType=InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            filters=arrayOf(InputFilter.LengthFilter(12))
        })
        wallet=dropdown("Wallet",wallets)
        kind=dropdown("Transaction type", listOf("Expense","Income"))
        merchant=add(EditText(this).apply{
            hint="Merchant or sender (optional)";isSingleLine=true
            filters=arrayOf(InputFilter.LengthFilter(100))
        })
        category=dropdown("Category",expenseLabels)
        kind.onItemSelectedListener=object:AdapterView.OnItemSelectedListener{
            override fun onNothingSelected(p:AdapterView<*>?){}
            override fun onItemSelected(p:AdapterView<*>?,v:View?,i:Int,id:Long){
                val labels=if(i==1)incomeLabels else expenseLabels
                if(category.adapter.getItem(0)!=labels.first())category.adapter=choices(labels)
            }
        }
        label("Transaction date",13,purple)
        dateButton=button(date.toString()){
            DatePickerDialog(this,{_,y,m,d->changeDate(LocalDate.of(y,m+1,d))},date.year,date.monthValue-1,date.dayOfMonth).show()
        }
        save=button(if(pairing.isEmpty())"Close preview" else "Save transaction",true){if(pairing.isEmpty())finish() else submit()}
        button("Cancel"){finish()}
        if(saved!=null){
            capture=saved.getString("capture")?.takeIf{it.matches(Regex("receipt-[0-9]+[.]jpg"))}?.let{File(cacheDir,"capture/"+it)}
            amount.setText(saved.getString("amount"))
            merchant.setText(saved.getString("merchant"))
            wallet.setSelection(saved.getInt("wallet").coerceIn(wallets.indices))
            val income=saved.getInt("kind")==1
            kind.setSelection(if(income)1 else 0)
            category.adapter=choices(if(income)incomeLabels else expenseLabels)
            category.setSelection(saved.getInt("category").coerceIn(0,category.count-1))
            changeDate(LocalDate.parse(saved.getString("date")!!))
            source=saved.getString("source")?:"manual"
        }
    }
    override fun onSaveInstanceState(out:Bundle){
        super.onSaveInstanceState(out)
        out.putString("capture",capture?.name)
        out.putString("amount",amount.text.toString());out.putString("merchant",merchant.text.toString())
        out.putInt("wallet",wallet.selectedItemPosition);out.putInt("kind",kind.selectedItemPosition)
        out.putInt("category",category.selectedItemPosition);out.putString("date",date.toString());out.putString("source",source)
    }

    private fun camera(){
        runCatching{
            val dir=File(cacheDir,"capture").apply{mkdirs()}
            val file=File.createTempFile("receipt-",".jpg",dir)
            capture=file
            val uri=FileProvider.getUriForFile(this,"$packageName.images",file)
            startActivityForResult(Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply{
                putExtra(MediaStore.EXTRA_OUTPUT,uri)
                clipData=ClipData.newRawUri("Receipt",uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            },CAMERA)
        }.onFailure{capture?.delete();capture=null;notifyUser("Camera unavailable. Choose a saved photo instead.")}
    }
    private fun pick(){
        runCatching{
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply{
                addCategory(Intent.CATEGORY_OPENABLE);type="image/*"
            },PICK)
        }.onFailure{notifyUser("Unable to open the photo picker. Enter the details below.")}
    }
    @Deprecated("Uses the platform activity result callback")
    override fun onActivityResult(request:Int,result:Int,data:Intent?){
        super.onActivityResult(request,result,data)
        val photo=if(request==CAMERA)capture else null
        capture=null
        if(result!=RESULT_OK){photo?.delete();return}
        val uri=photo?.let{Uri.fromFile(it)}?:data?.data?.takeIf{it.scheme=="content"}?:return
        scanning=true;save.isEnabled=false
        notifyUser("Reading image… First use may need a model download through Google Play services.")
        decoder.execute{
            val bitmap=runCatching{
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(contentResolver,uri)){d,info,_->
                    d.allocator=ImageDecoder.ALLOCATOR_SOFTWARE
                    val largest=maxOf(info.size.width,info.size.height)
                    if(largest>2200)d.setTargetSampleSize((largest+2199)/2200)
                }
            }.getOrNull()
            photo?.delete()
            runOnUiThread{
                if(isDestroyed||isFinishing){bitmap?.recycle();return@runOnUiThread}
                if(bitmap==null){done();notifyUser("Couldn’t open this image. Try a JPEG or PNG.");return@runOnUiThread}
                val reader=TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
                reader.process(InputImage.fromBitmap(bitmap,0)).addOnCompleteListener{task->
                    reader.close();bitmap.recycle()
                    if(!isDestroyed&&!isFinishing){
                        done()
                        if(task.isSuccessful)read(task.result.text)
                        else notifyUser("Scanner unavailable. Connect to the internet for the first model download, then retry or enter manually.")
                    }
                }
            }
        }
    }
    private fun done(){scanning=false;save.isEnabled=true}
    override fun onDestroy(){decoder.shutdown();super.onDestroy()}

    private fun read(text:String){
        val draft=readDraft(text,mode=="receipt")
        if(draft==null){
            amount.setText("");merchant.setText("");source="manual"
            notifyUser("No clear payment total. Try a tighter crop or enter it manually.");return
        }
        source=mode
        amount.setText(draft.cents.toBigDecimal().movePointLeft(2).toPlainString())
        merchant.setText(draft.merchant)
        val index=wallets.indexOf(draft.wallet)
        if(index>=0)wallet.setSelection(index)
        kind.setSelection(if(draft.income)1 else 0)
        val labels=if(draft.income)incomeLabels else expenseLabels
        category.adapter=choices(labels)
        category.setSelection(labels.indexOf(draft.category).coerceAtLeast(0))
        changeDate(draft.date?:LocalDate.now(manila))
        notifyUser("Check the total and wallet before saving."+if(draft.date==null)" No clear date, using today." else "")
    }
    private fun submit(){
        val cents=pesos(amount.text.toString())
        if(cents==null){amount.error="Enter ₱0.01 to ₱10,000,000 with up to two decimal places.";amount.requestFocus();return}
        if(date>LocalDate.now(manila)||date.year<1900){notifyUser("Choose today or a past date.");return}
        val income=kind.selectedItemPosition==1
        val item=JSONObject().put("id",key).put("at",System.currentTimeMillis()).put("amount",cents)
            .put("wallet",wallet.selectedItem.toString()).put("type",if(income)"income" else "expense")
            .put("label",if(income)"Money received" else "Payment")
            .put("entry",JSONObject().put("date",date.toString()).put("source",source)
                .put("category",category.selectedItem.toString()).put("merchant",merchant.text.toString().trim())
                .put("allowDuplicate",false))
        save.isEnabled=false
        val saved=runCatching{
            state{
                check(it.optString("token")==pairing&&!it.optBoolean("expired"))
                check(it.items("send:").size+it.items("review:").size<200)
                it.put("send:$key",item)
            }
        }.isSuccess
        if(!saved){save.isEnabled=true;notifyUser("Couldn’t queue this transaction. Check your pairing and review queue.");return}
        scheduleSync()
        Toast.makeText(this,"Queued for sync",Toast.LENGTH_SHORT).show()
        finish()
    }
}