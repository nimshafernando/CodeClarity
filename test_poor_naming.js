// Function to process user data
function procUsrDta(inp, cfg) {
    let res = [];
    let idx = 0;
    
    // Loop through itemsgggg
    for (let i = 0; i < inp.length; i++) {
        let itm = inp[i];
        
        // Check if valiadddad daddada
        if (!itm.vld) {
            continue;
        }
        
        // Get nm and em
        let nm = itm.nm;
        let em = itm.em;
        let ph = itm.ph;
        
        // Transform datadasdasd
        let obj = {
            n: nm.toUpperCase(),
            e: em.toLowerCase(),
            p: ph.replace(/\D/g, ''),
            t: Date.now(),
            s: cfg.src || 'dflt'
        };
        
        res.push(obj);
    }
    
    return res;
}

// Calc sum of nums
function clcSum(arr) {
    let t = 0;
    for (let j = 0; j < arr.length; j++) {
        t += arr[j];
    }
    return t;
}

// Check if str contains spcl chars
function chkSpc(str) {
    let ptrn = /[!@#$%^&*]/;
    return ptrn.test(str);
}

// Mnp array vals
function mnpArrVals(a, fn) {
    let b = [];
    for (let k = 0; k < a.length; k++) {
        b.push(fn(a[k]));
    }
    return b;
}

// Get usr by id
function getUsrById(id, db) {
    let res = null;
    for (let x = 0; x < db.length; x++) {
        if (db[x].id === id) {
            res = db[x];
            break;
        }
    }
    return res;
}